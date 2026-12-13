# Music source providers

On-demand resolution of playable sources (audio/video URLs) for one OP/ED
track. Mirrors the episode `VideoSourceProvider` registry: a provider is an
in-process TypeScript module listed in an array; there is no dynamic loading.

## Interface (`src/libs/music-providers/types.ts`)

```ts
interface MusicSourceProvider {
  readonly id: string
  resolveMusic(lookup: MusicLookup): Promise<NormalizedMusicSource[]>
}
```

- `MusicLookup`: `{ musicId, animeMalId, title, type: 'OP' | 'ED', sequence?, artists }`.
  The scraper loads it from its DB by music id (anime MAL id through
  `anime_music`, artists through `music_artist`).
- `NormalizedMusicSource`: `{ provider, kind: 'full' | 'clip', audioUrl?, videoUrl?,
  resolution?, songId?, startMs?, endMs?, durationMs? }`, plus `versionId` /
  `version` (AnimeThemes entry id / number) used to persist. `clip` is reserved
  for a future episode-clip provider.
- Return `[]` when the provider has nothing; throw only on failure.

## Registry (`registry.ts`)

`MusicProviderRegistry(providers, store, { providerDeadlineMs })` runs every
provider concurrently with a per-provider deadline (default 12 s). A provider
that throws or times out is logged (`scope: music-providers`) and contributes
nothing; the others still answer. Results are merged in provider order and
de-duplicated. Hits are persisted through the injected `MusicStore`
(`createMusicDbStore()` in production), which reuses
`animeThemesRepository.saveAnimeThemes` (the AnimeThemes ingestion upsert) for
`music_version` / `music_resolution`. `music_resolution` is unique on
`(song_id, resolution)`; a version owned by another track, or a
`(song_id, resolution)` stored under another version, is never reassigned
(`persist-plan.ts`). A persistence failure is logged and does not drop the
sources from the response.

## AnimeThemes provider (`animethemes-provider.ts`)

Queries by MAL anime id: REST `api.animethemes.moe` first, falling back to
`graphql.animethemes.moe` (`findAnimeByExternalSite`) on any REST failure
(REST answered 503 on 2026-12-11). Outbound requests use the provider-proxy
aware fetch (`PROVIDER_PROXY_URL`). Matching: same type and equal normalized
title (case, punctuation and bracketed text ignored). The MAL `sequence` never
matches on its own because it drifts; it only picks between themes whose titles
already agree.

## Adding a provider

1. Create `src/libs/music-providers/<name>-provider.ts` exporting a class that
   implements `MusicSourceProvider` (inject `fetch` for tests).
2. Add an instance to the array passed to `MusicProviderRegistry` in
   `src/server.ts`.
3. Test it with fakes (see `tests/music-providers/`). Only `kind: 'full'`
   sources that carry `songId`, `versionId` and `resolution` are persisted.

## Endpoint: `POST /v1/resolve-music`

Served by the provider server next to `/v1/resolve`; same
`Authorization: Bearer <PROVIDER_SERVICE_SECRET>` check.

Request: `{ "musicId": <positive integer> }`.

| Status | Body |
|---|---|
| 200 | `{ "sources": NormalizedMusicSource[] }` (`[]` when nothing is found, or when the track exists but is not an OP/ED or has no anime link) |
| 400 | `{ "error": "<reason>" }` invalid JSON or `musicId` |
| 401 | `{ "error": "Unauthorized" }` |
| 404 | `{ "error": "NotFound" }` only when the music row does not exist |
| 500 | `{ "error": "<message>" }` |

Concurrent requests for the same `musicId` share one resolve (in-flight
de-dup). Unlike `/v1/resolve` there is no negative cache.

## Previews: `POST /v1/resolve-preview`

30 s try-before-play clips, resolved on demand, never a player source and never
persisted (Deezer signs its URLs). `MusicPreviewResolver`
(`preview-resolver.ts`) runs the keyless providers in parallel, each under a
deadline (default 8 s); a failing provider only drops itself.

- `ItunesPreviewProvider` (`itunes.apple.com/search`, `entity=song`) and
  `DeezerPreviewProvider` (`api.deezer.com/search`). Both return at most one
  hit: the best title match with a preview URL, similarity >= 0.6
  (`similarity.ts`, bigram Dice over `normalizeText`, brackets and punctuation
  ignored); artist similarity only breaks ties.
- Request, auth and error shapes are the same as `/v1/resolve-music`
  (`music-id-route.ts`). 200 body:
  `{ "previews": [{ provider, previewUrl, trackName, artistName, artworkUrl?, durationMs?, matchScore }] }`,
  best score first, `[]` when nothing matches (or the track is not an OP/ED
  with an anime link). 404 `NotFound` only when the music row does not exist.

## Lyrics: `POST /v1/resolve-lyrics`

`MusicLyricsResolver` (`lyrics-resolver.ts`), all requests through the
proxy-aware fetch:

1. NetEase (`/api/search/get` then `/api/song/lyric`; the `/web` search variant
   is encrypted) and LRCLIB (`lrclib.net/api/search`) run in parallel.
2. Only when neither returns lyrics, Uta-Net (plain text) runs. Its WAF answers
   403 to a User-Agent containing "(KHTML, like Gecko)", so it sends a plain
   Chrome UA.
3. Synced LRC wins over plain; the higher title match wins inside each group.
   NetEase `tlyric` is returned as `translation` even when LRCLIB supplied the
   synced text. Every source needs title similarity >= 0.6.

200 body: `{ "lyrics": null }` when nothing was found, else
`{ "lyrics": { source, synced, lrc?, plain?, translation?, matchScore } }`
(`lrc` only when `synced`). Not persisted by the scraper, and no TV-size
alignment here (that is the lyric aligner, `bun run lyrics:align`). Auth and 400/401/404/500
shapes match `/v1/resolve-music`.

## TV-size alignment: lyric worker

The resolver above returns full-song lyrics. Synced karaoke for the TV-size cut
AnimeThemes serves is produced by the TypeScript aligner in
[`src/libs/lyric-aligner/`](../src/libs/lyric-aligner/) (CLI
`scripts/lyrics-align.ts`). It polls `music_lyric_cut` rows with
`status='pending'` (the app's queue, most recently requested first), aligns the
stored lyrics to the cut audio with a free-jump Viterbi over ASR words, adds
ES/EN/provider translations by `sourceIndex`, and writes
`lines`/`confidence`/`status` (`aligned`, `plain` or `failed`) back. Romaji is
derived by the web app on read.

```bash
bun run lyrics:align --cut version:15105 --once   # one cut (dry run if the row is finished)
bun run lyrics:align --cut version:15105 --once --force      # overwrite a finished row
bun run lyrics:align --cut version:15105 --once --engine gemini --if-better
bun run lyrics:align --watch                      # poll the queue
```

ASR engines (`--engine whispercpp|gemini|auto`, default `auto`): whisper.cpp
(`WHISPER_CLI_PATH`, `WHISPER_MODEL_PATH`, optional `WHISPER_MODEL_PATH_LARGE`;
one process at a time through a lock file) first, then Gemini
(`@google/genai`, model `gemini-3.5-transcribe`, word timestamps) when whisper
fails, explains under 60% of its words or the result would be `plain`. The key
comes from `GEMINI_API_KEY` or the file `GEMINI_API_KEY_FILE` (default
`~/.config/anidev/gemini-api-key`) and is never logged. Database:
`LYRICS_DATABASE_URL` or `DATABASE_URL`.

#### Gemini call guard (transcription and translation share it)

One guard (`asr/gemini-call.ts`) serves every Gemini request of a run:
`GEMINI_MAX_CALLS` (200) and `GEMINI_MIN_INTERVAL_S` (default 8) apply to
ASR and translation together, and one cooldown clock covers both: when any
call gets HTTP 429/503, all callers wait. A rate limit retries after the
server's `Retry-After` (or `retryDelay` in the body) and otherwise after 30 s,
60 s and 120 s (max 3 retries), then fails with the typed
`GeminiRateLimitError` (never swallowed: the translate CLI and
`--missing` stop on it). A 429 loop means WAIT: it is a quota, not a bug;
Google resets the daily quota at midnight Pacific time. Do not rerun in a
loop, check the quota first.

#### Translation (Gemini first, no silent fallback)

Translations use `GEMINI_TRANSLATE_MODEL` (default `gemini-3.8-flash`); set
`GEMINI_TRANSLATE_MODEL_FALLBACK` (unset = none) to try a second model once
when the primary is rate limited (it ignores the shared cooldown, since quotas
are per model). When Gemini translation fails, the lines keep NO `es`/`en`
(LibreTranslate no longer fills in silently). `--allow-fallback` on
`lyrics:align` or `LYRICS_TRANSLATE_FALLBACK=libretranslate` re-enables it
(server at `LYRICS_TRANSLATION_URL`, default `http://127.0.0.1:5000`); that
output is NOT marked in the cut JSON (an unknown field would reach the API
through `cleanAlignedLines`' spread in anidev), so use it only knowingly.

A translation is stored only when it is real: not empty and, for a source in
another language, not equal to the source (case and punctuation ignored;
single words, interjections such as "la la la" and non-letter lines are
exempt). Cached entries failing the check are ignored, and a chunk with such
lines is asked once more before they are left absent. Romaji Japanese is
detected as `ja-romaji` (so both `es` and `en` are requested) and Spanish as
`es`.

Repair stored cuts (aligned or plain, absent or invalid `es`/`en`):

```bash
bun run lyrics:translate --missing --dry-run          # counts + cut keys only
bun run lyrics:translate --missing --limit 10         # one Gemini call per cut
```

It stops at the first `GeminiRateLimitError` and prints counts (`repaired`,
`stillMissing`, `failed`, `stoppedBy`).

### Official line first (gap fill)

When Gemini hears a sung stretch that no aligned lyric line covers, the
aligner no longer trusts the transcript blindly. Each transcript line is
compared (`official-match.ts`) with the UNUSED official lines near its
neighbours (`sourceIndex` +-4, `official-line.ts`); similarity is the best of
normalized edit distance, a consonant skeleton ("take it far" and "take the
fall" sound alike) and word overlap, threshold `OFFICIAL_MATCH_THRESHOLD` =
0.65. A hit shows the OFFICIAL text, keeps its `sourceIndex` (translations
apply) and gets confidence 0.6; otherwise the transcript text stays with
confidence 0.5 and no `sourceIndex`. That pair (confidence <= 0.5, no
`sourceIndex`) is the marker of a transcript-only line: the stored JSON gains
no new field.

### Popularity queue (local database only)

The worker claims real user requests first (the web app bumps `updated_at`),
then falls back to anime popularity. Feed it with:

```bash
bun run lyrics:enqueue-popular --limit 30 --dry-run   # counts only
bun run lyrics:enqueue-popular --limit 30
bun run lyrics:enqueue-popular --restamp [--dry-run]   # see "Prefetch ordering"
```

It ranks songs by the best `anime.popularity_rank` of their anime (via
`anime_music`; ties by `members`), keeps songs with a synced row in
`music_lyrics` and no aligned cut, picks the cut the player plays (lowest
`music_version.version` with a `music_resolution` audio/video URL) and creates
the missing `pending` `version:<id>` rows (`ON CONFLICT DO NOTHING`, stamped
with an old `updated_at` so any user request goes first). `--limit` caps the
NEW rows per run; running it twice adds nothing twice. It prints counts only.
Lyrics are not fetched here: only songs somebody already opened have a
`music_lyrics` row, so the pool grows with usage or with the prefetch below.

### Lyrics prefetch (local only)

```bash
bun run lyrics:prefetch-popular --limit 40 --dry-run   # counts only
bun run lyrics:prefetch-popular --limit 40 [--sleep-ms 2500]
```

Takes the songs with NO `music_lyrics` row and a playable version, ranked like
the queue feeder (best `anime.popularity_rank`, then `members`), and asks the
LOCAL web app for each one: `GET http://localhost:4321/api/music/<id>/lyrics?cut=version:<versionId>`
(`LYRICS_PREFETCH_BASE_URL` to change). That endpoint resolves the lyrics at
the providers through the scraper, upserts `music_lyrics` and the `pending`
cut, so the scraper has no provider client of its own here. After each found
song (`synced` or `plain`) the run restamps that cut (see "Prefetch ordering"),
so the new songs are aligned in popularity order.

**Prefetch ordering.** The web app stamps the pending cut with `updated_at = now`,
and the worker claims newest-first, so a prefetch would align its songs least
popular first and look like fresh user requests. The prefetch therefore resets
`updated_at` to the feeder stamp (`ENQUEUED_AT`, `2000-01-01`, same as
`lyrics:enqueue-popular`) for the touched cut, only when it is `pending`,
`attempts = 0`, has no `lines` and its `updated_at` lies within 24 h before to
120 s after the request. A user opening the song later bumps `updated_at` to
now again and goes first. Repair of earlier runs:
`bun run lyrics:enqueue-popular --restamp [--dry-run]` restamps, for every song
the attempt log (`lyrics-prefetch.json`) holds as `found`, its pending
never-attempted line-less cuts under the same window (relative to that song's
`lastTried`). Cuts bumped more than 120 s after the prefetch are treated as
user requests and kept. It prints `{restamped, songs, dryRun}`; idempotent.

- Sequential, one song at a time, at least 2 s between requests (`--sleep-ms`
  can only raise it). Honest `User-Agent`. 429/5xx back off 30 s, 60 s, ...
  (max 5 min); 5 consecutive errors abort the run (exit code 1).
- Daily limit `LYRICS_PREFETCH_DAILY_MAX` (default 150 songs per local day,
  `0` = unlimited), counter in `~/.cache/opencode-voice/lyrics-prefetch-budget.json`,
  separate from the aligner budget. At the limit it prints a message and exits.
- Checks `/api/health/readiness` first and stops if the dev server is down.
- Attempt log `~/.cache/opencode-voice/lyrics-prefetch.json` (no DB changes):
  per song `lastTried` and `found` (never retried) / `none` (retried after 30
  days) / `error` (retried after 1 day). Delete the file to retry everything.
- SIGINT finishes the current request and exits. Output is counts only
  (`synced`, `plain`, `none`, `error`, `skipped`, `remainingBudget`).
- A `none` can also be the web app's short failure marker or a disabled
  provider service (the API answers `lyrics: null` in both cases).
- Local only: never at request time and never against a production database
  or host.

Daily budget: `lyrics:align --watch` and `--once` stop at `LYRICS_DAILY_MAX`
songs per local day (default 60, about 2 Gemini calls each: align + translate;
`0` = unlimited). The counter lives in `~/.cache/opencode-voice/` (file
`LYRICS_BUDGET_FILE`, default `lyrics-daily-budget.json`) and resets by local
date. At the limit the watcher logs `daily budget reached` and sleeps (checking
every minute) until midnight; SIGINT/SIGTERM finish the current cut and exit.
Permanent failures (no audio, no lyrics) cost no Gemini call and are not
counted; explicit `--cut` runs are not counted either.

Local only: point `LYRICS_DATABASE_URL` at the local Postgres. Production
queues are filled and watched by the maintainer, never by the request path
or by these scripts running against a production database.
