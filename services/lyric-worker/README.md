# lyric-worker

On-demand worker that turns raw lyrics into per-cut aligned lyrics for the
karaoke player: it places each lyric line inside the TV-size cut (the cut is
not always the start of the song), adds romaji and ES/EN translations, and
writes the result to `music_lyric_cut`. Zero cost: runs on our own VPS, CPU
only, concurrency 1, no initial batch.

## How it works

The database is the queue. The app upserts a `music_lyric_cut` row with
`status='pending'` when lyrics are requested for a cut. The worker:

1. Sweeps pending rows that exhausted `MAX_ATTEMPTS` to `failed`.
2. Claims one row (`UPDATE ... WHERE id = (SELECT ... FOR UPDATE SKIP LOCKED
   LIMIT 1) RETURNING`), incrementing `attempts`. A retry waits `RETRY_DELAY_S`.
3. `cut_key = version:<versionId>`: audio comes from `music_resolution`
   (`audio_url`, else `video_url`). `episode:...` cuts are not supported yet and
   are marked `failed` (`episode cuts not supported yet`) without retries.
4. Downloads the audio (size cap, timeout), decodes to 16 kHz mono with ffmpeg.
5. faster-whisper `small` (int8, CPU, word timestamps) transcribes it; the model
   is freed right after.
6. Fuzzy matching (rapidfuzz, kana/width/punctuation normalized) finds the best
   contiguous window of source lyric lines inside the transcript and assigns
   each line a start time. `confidence = matched-line ratio x mean score`.
7. pykakasi romaji per line (Japanese lyrics).
8. NLLB-600M (CTranslate2 int8) translates each line to ES and EN, one model
   loaded at a time and freed afterwards. A stored English `translation_lrc`
   is reused for `en`; Chinese NetEase translations are not reused.
9. Persists `lines`, `confidence`, `duration_ms`, `status`:
   - `aligned`: confidence >= `ALIGN_THRESHOLD` and >= `MIN_MATCHED_LINES` lines.
   - `plain`: low confidence. `lines` holds the whole lyrics with `timeMs: 0`
     (not synced; do not use for karaoke highlighting) plus romaji/translations.
   - `failed`: permanent error or attempts exhausted, with `error`.

Idle polling backs off 5 s -> 60 s (`POLL_MIN_S`, `POLL_MAX_S`).

## Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | required | PostgreSQL URL (the app database) |
| `ALIGN_THRESHOLD` | `0.6` | Min confidence for `aligned` |
| `MIN_MATCHED_LINES` | `3` | Min matched lines for `aligned` |
| `MAX_ATTEMPTS` | `3` | Attempts before `failed` |
| `RETRY_DELAY_S` | `120` | Wait before retrying a failed attempt |
| `POLL_MIN_S` / `POLL_MAX_S` | `5` / `60` | Idle backoff bounds |
| `WHISPER_MODEL` | `small` | faster-whisper model |
| `WHISPER_VAD` | `false` | Silero VAD pre-filter; keep off for songs (it strips vocals over music) |
| `WHISPER_THREADS` / `WHISPER_BEAM_SIZE` | `2` / `3` | Whisper CPU threads, beam |
| `TRANSLATE_REPO` | `JustFrederik/nllb-200-distilled-600M-ct2-int8` | CTranslate2 NLLB repo |
| `TRANSLATE_THREADS` | `2` | Translation CPU threads |
| `TRANSLATE_LANGS` | `es,en` | Target languages |
| `MODEL_CACHE_DIR` | `/models` | Model cache (mount a volume) |
| `MAX_AUDIO_MB` / `MAX_AUDIO_SECONDS` | `40` / `300` | Download cap, decode cap |
| `DOWNLOAD_TIMEOUT_S` | `60` | Download timeout |
| `LOG_LEVEL` | `INFO` | Python log level |

## Run locally

Needs Python 3.11+ and ffmpeg. Use a virtualenv.

    cd services/lyric-worker
    python -m venv .venv && . .venv/bin/activate
    pip install -e ".[dev]"
    pytest                      # pure parts only: no network, no models
    DATABASE_URL=postgres://... MODEL_CACHE_DIR=./.models python -m lyric_worker

Only point `DATABASE_URL` at a database you own; never production from a laptop.

## Deploy on Dokploy

Add a Compose service from this repo with compose path
`services/lyric-worker/docker-compose.lyric-worker.yml`, set `DATABASE_URL`
(the app's internal DB URL), keep it on `dokploy-network`. The first job
downloads the models (~1 GB) into the `lyric_worker_models` volume.

## Sizing

Target VPS: 4 vCPU / 8 GB (~3.7 GB free). Compose limits: `cpus: 2`,
`mem_limit: 2.5g`. Peak memory is one model at a time (Whisper small int8
~0.6 GB, NLLB-600M int8 ~0.9 GB) plus audio buffers.

Measured on 2 cores: 47-85 s per ~90 s cut (Whisper ~12 s, ~24 s download +
decode + model load; NLLB dominates for `plain` cuts). Peak RSS 1.75 GB (under
the 2.5 GB limit), ~544 MB idle.

Notes: VAD is off by default because Silero VAD removed 83 of 91 s of vocals on
a real OP and every cut degraded to `plain`. `av` is pinned `>=17,<19`:
faster-whisper 1.2.1 allows `av>=11`, but `av` 19 raises `TypeError: open() got
an unexpected keyword argument 'metadata_errors'`. AnimeThemes answers 403 to
HEAD requests; use GET.

## Verified dependency versions (2026-12-11)

faster-whisper 1.2.1, ctranslate2 4.9.2, pykakasi 2.3.0, rapidfuzz 3.14.7,
psycopg 3.3.10, httpx 0.29.0, sentencepiece 0.2.3 (latest on PyPI);
`WhisperModel(... compute_type, cpu_threads, download_root)`,
`transcribe(word_timestamps, vad_filter)` and
`ctranslate2.Translator(... intra_threads).translate_batch(target_prefix=...)`
checked against the library docs.
