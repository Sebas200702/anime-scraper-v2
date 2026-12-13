"""Transcribe + align one wav, escalating to a larger model when ASR is weak."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from pathlib import Path

from .align_global import align_global
from .config import Config
from .models import TranscriptWord
from .transcribe_whispercpp import EXPLAINED_MIN

log = logging.getLogger(__name__)


@dataclass
class Aligned:
    lines: list[dict]  # {timeMs, text, sourceIndex, [endMs, confidence, words]}
    confidence: float
    matched: int
    threshold: float
    explained: float = 1.0  # share of ASR words the lyrics explain (global only)


def align_words(
    cfg: Config, texts: list[str], times: list[int], words: list[TranscriptWord],
    duration_ms: int,
) -> Aligned:  # fmt: skip
    if cfg.align_mode == "greedy":
        from .align import align_lines, build_stream  # needs rapidfuzz

        old = align_lines(texts, build_stream(words))
        lines = [{"timeMs": x.time_ms, "text": x.text, "sourceIndex": x.source_index}
                 for x in old.lines]  # fmt: skip
        return Aligned(lines, old.confidence, old.matched, cfg.align_threshold)
    new = align_global(texts, times, words, duration_ms)
    return Aligned(new.lines, new.confidence, new.matched, cfg.global_threshold,
                   new.explained)  # fmt: skip


def _transcribe(transcriber, wav: Path, lang: str, prompt: str, large: bool = False):
    if hasattr(transcriber, "can_escalate"):  # whisper.cpp: prompt + model choice
        return transcriber.transcribe(wav, lang, prompt=prompt, large=large)
    return transcriber.transcribe(wav, lang)


def transcribe_and_align(
    cfg: Config, transcriber, wav: Path, asr_lang: str, prompt: str,
    texts: list[str], times: list[int], duration_ms: int,
) -> Aligned:  # fmt: skip
    words = _transcribe(transcriber, wav, asr_lang, prompt)
    result = align_words(cfg, texts, times, words, duration_ms)
    if result.explained < EXPLAINED_MIN and getattr(transcriber, "can_escalate", False):
        log.info("only %.0f%% of ASR words explained; escalating", result.explained * 100)
        words = _transcribe(transcriber, wav, asr_lang, prompt, large=True)
        better = align_words(cfg, texts, times, words, duration_ms)
        if better.confidence >= result.confidence:
            result = better
    elif result.explained < EXPLAINED_MIN:
        log.info("only %.0f%% of ASR words explained; no larger model configured",
                 result.explained * 100)  # fmt: skip
    return result
