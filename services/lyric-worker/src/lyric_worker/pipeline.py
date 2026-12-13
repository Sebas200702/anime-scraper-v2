"""One cut end to end: audio, transcript, alignment, romaji, translation."""

from __future__ import annotations

import logging
import tempfile
from collections.abc import Callable
from pathlib import Path
from typing import Protocol

from .align_stage import transcribe_and_align
from .audio import PermanentError, fetch_wav
from .config import Config
from .cuts import EpisodeCut, VersionCut, parse_cut_key
from .language import detect_language
from .lrc import parse_lrc, parse_plain
from .models import Job, LyricsRecord, Outcome, TranscriptWord
from .cut_output import build_output
from .status import decide_status
from .transcribe_whispercpp import build_prompt, whisper_language

log = logging.getLogger(__name__)


class Store(Protocol):
    def lyrics(self, music_id: int) -> LyricsRecord | None: ...
    def audio_url(self, version_id: int, music_id: int) -> str | None: ...


class Transcribing(Protocol):
    def transcribe(
        self, wav: Path, language: str, prompt: str = ""
    ) -> list[TranscriptWord]: ...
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


def process(
    job: Job, cfg: Config, store: Store, transcriber: Transcribing,
    make_translator: Callable[[], Translating | None],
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
    cpp = hasattr(transcriber, "can_escalate")
    asr_lang = whisper_language(texts_all) if cpp else lang
    prompt = build_prompt(lyrics.title or "", texts_all)
    with tempfile.TemporaryDirectory(prefix="lyric-") as tmp:
        wav, duration = fetch_wav(
            url, Path(tmp), cfg.max_audio_mb, cfg.max_audio_seconds,
            cfg.download_timeout_s,
        )  # fmt: skip
        try:
            result = transcribe_and_align(
                cfg, transcriber, wav, asr_lang, prompt, texts_all, times_all, duration
            )  # fmt: skip
        finally:
            transcriber.close()

    status = decide_status(
        result.confidence, result.matched, result.threshold, cfg.min_matched_lines
    )
    lines = result.lines
    if status != "aligned":  # plain: whole lyrics, no usable timing
        lines = [{"timeMs": 0, "text": t, "sourceIndex": i}
                 for i, t in enumerate(texts_all)]  # fmt: skip
    out = build_output(lines, lang, cfg, lyrics, texts_all, times_all, make_translator)
    return Outcome(status, out, result.confidence, duration)
