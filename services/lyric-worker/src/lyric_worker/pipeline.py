"""One cut end to end: audio, transcript, alignment, romaji, translation."""

from __future__ import annotations

import logging
import tempfile
from collections.abc import Callable
from pathlib import Path
from typing import Protocol

from .align import align_lines, build_stream
from .audio import PermanentError, fetch_wav
from .config import Config
from .cuts import EpisodeCut, VersionCut, parse_cut_key
from .language import detect_language
from .lrc import parse_lrc, parse_plain
from .models import Job, LyricsRecord, Outcome, OutputLine, TranscriptWord
from .romaji import to_romaji
from .status import decide_status
from .translate import pair_translation_lines, pick_reusable_translation

log = logging.getLogger(__name__)


class Store(Protocol):
    def lyrics(self, music_id: int) -> LyricsRecord | None: ...
    def audio_url(self, version_id: int, music_id: int) -> str | None: ...


class Transcribing(Protocol):
    def transcribe(self, wav: Path, language: str) -> list[TranscriptWord]: ...
    def close(self) -> None: ...


class Translating(Protocol):
    def translate(self, lines: list[str], src: str, dst: str) -> list[str]: ...
    def close(self) -> None: ...


def _source_lines(lyrics: LyricsRecord) -> tuple[list[str], list[int]]:
    """Source text lines and their LRC times (empty when only plain text)."""
    if lyrics.lrc:
        parsed = parse_lrc(lyrics.lrc)
        if parsed:
            return [x.text for x in parsed], [x.time_ms for x in parsed]
    return parse_plain(lyrics.plain or ""), []


def _translate_lines(
    texts: list[str], source_idx: list[int], src_times: list[int],
    lyrics: LyricsRecord, lang: str, cfg: Config, translator: Translating,
) -> dict[str, list[str | None]]:  # fmt: skip
    """ES/EN per line; reuses a stored English translation when present."""
    reuse: list[str | None] = [None] * len(texts)
    if lyrics.translation_lrc and src_times:
        stamps = [src_times[i] for i in source_idx]
        stored = pair_translation_lines(stamps, parse_lrc(lyrics.translation_lrc))
        reuse = [pick_reusable_translation(t, "en") if t else None for t in stored]
    out: dict[str, list[str | None]] = {}
    for target in cfg.translate_langs:
        if target == lang:
            continue
        todo = [i for i, r in enumerate(reuse) if target != "en" or r is None]
        result: list[str | None] = [reuse[i] if target == "en" else None
                                    for i in range(len(texts))]  # fmt: skip
        translated = translator.translate([texts[i] for i in todo], lang, target)
        for i, text in zip(todo, translated, strict=True):
            result[i] = text
        out[target] = result
    return out


def process(
    job: Job, cfg: Config, store: Store, transcriber: Transcribing,
    make_translator: Callable[[], Translating],
) -> Outcome:  # fmt: skip
    cut = parse_cut_key(job.cut_key)
    if isinstance(cut, EpisodeCut):
        raise PermanentError("episode cuts not supported yet")
    assert isinstance(cut, VersionCut)

    lyrics = store.lyrics(job.music_id)
    if lyrics is None:
        raise PermanentError("no lyrics stored for this track")
    texts_all, times_all = _source_lines(lyrics)
    if not texts_all:
        raise PermanentError("lyrics are empty")
    url = store.audio_url(cut.version_id, job.music_id)
    if not url:
        raise PermanentError("no audio resolution for this cut")

    lang = detect_language(texts_all)
    with tempfile.TemporaryDirectory(prefix="lyric-") as tmp:
        wav, duration = fetch_wav(
            url, Path(tmp), cfg.max_audio_mb, cfg.max_audio_seconds,
            cfg.download_timeout_s,
        )  # fmt: skip
        try:
            words = transcriber.transcribe(wav, lang)
        finally:
            transcriber.close()

    result = align_lines(texts_all, build_stream(words))
    status = decide_status(
        result.confidence, result.matched, cfg.align_threshold, cfg.min_matched_lines
    )
    if status == "aligned":
        texts = [line.text for line in result.lines]
        stamps = [line.time_ms for line in result.lines]
        source_idx = [line.source_index for line in result.lines]
    else:  # plain: whole lyrics, no usable timing
        texts, stamps, source_idx = texts_all, [0] * len(texts_all), list(
            range(len(texts_all))
        )  # fmt: skip

    translations: dict[str, list[str | None]] = {}
    translator = make_translator()
    try:
        translations = _translate_lines(
            texts, source_idx, times_all, lyrics, lang, cfg, translator
        )
    except Exception:  # translation is best-effort; keep alignment + romaji
        log.exception("translation failed for cut %s", job.cut_key)
    finally:
        translator.close()

    lines = [
        OutputLine(
            timeMs=stamps[i], text=texts[i],
            romaji=to_romaji(texts[i]) if lang == "ja" else None,
            es=(translations.get("es") or [None] * len(texts))[i],
            en=(translations.get("en") or [None] * len(texts))[i],
        )
        for i in range(len(texts))
    ]  # fmt: skip
    return Outcome(status, lines, result.confidence, duration)
