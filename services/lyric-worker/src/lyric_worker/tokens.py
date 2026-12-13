"""Unit tokenization and fuzzy similarity shared by the global aligner (pure).

A unit is a latin/hangul word, a digit run, or ONE CJK/kana character, so lyrics
and ASR output compare the same way whatever the script.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from functools import lru_cache

from .models import TranscriptWord

_FOLDS = (("ph", "f"), ("ck", "k"), ("ght", "t"), ("ee", "i"), ("ea", "i"),
          ("ou", "u"), ("gh", ""))  # fmt: skip
_CJK = re.compile(r"[぀-ヿ㐀-鿿ｦ-ﾟ]")
_ASCII_WORD = re.compile(r"[a-z0-9]+")


@dataclass(frozen=True)
class Unit:
    raw: str
    norm: str
    start: float = 0.0  # seconds; only set for ASR units
    end: float = 0.0
    line: int = -1  # lyric line index; only set for lyric units


try:  # optional: kana -> romaji so kana lyrics match romaji-ish ASR
    import pykakasi as _pykakasi

    _KAKASI = _pykakasi.kakasi()
except Exception:  # noqa: BLE001 - dependency is optional
    _KAKASI = None


def fold(text: str) -> str:
    """Lowercase, drop punctuation/apostrophes, katakana to hiragana, latin sounds."""
    text = unicodedata.normalize("NFKC", text).lower().replace("’", "'")
    out = []
    for char in text:
        if "ァ" <= char <= "ヶ":
            char = chr(ord(char) - 0x60)
        if char.isalnum():
            out.append(char)
    word = "".join(out)
    if _KAKASI is not None and _CJK.search(word) and len(word) == 1:
        word = _KAKASI.convert(word)[0]["hepburn"] or word
    if _ASCII_WORD.fullmatch(word):
        for old, new in _FOLDS:
            word = word.replace(old, new)
    return word


def split_units(text: str) -> list[str]:
    """Raw units of `text`: CJK chars one by one, other words whole."""
    units, buffer = [], ""
    for char in text:
        if _CJK.match(char):
            if buffer:
                units.append(buffer)
                buffer = ""
            units.append(char)
        elif char.isalnum() or (char in "'’" and buffer):
            buffer += char
        elif buffer:
            units.append(buffer)
            buffer = ""
    if buffer:
        units.append(buffer)
    return [u for u in units if fold(u)]


def lyric_units(lines: list[str]) -> list[Unit]:
    return [
        Unit(raw, fold(raw), line=index)
        for index, text in enumerate(lines)
        for raw in split_units(text)
    ]


def asr_units(words: list[TranscriptWord]) -> list[Unit]:
    """ASR words as units; a multi-unit word shares its time evenly."""
    out: list[Unit] = []
    for word in words:
        parts = split_units(word.text)
        for i, raw in enumerate(parts):
            span = (word.end - word.start) / len(parts)
            out.append(Unit(raw, fold(raw), word.start + i * span,
                            word.start + (i + 1) * span))  # fmt: skip
    return out


try:
    from rapidfuzz.fuzz import ratio as _ratio

    def _similarity(a: str, b: str) -> float:
        return _ratio(a, b) / 100
except ImportError:
    from difflib import SequenceMatcher

    def _similarity(a: str, b: str) -> float:
        return SequenceMatcher(None, a, b).ratio()


@lru_cache(maxsize=200_000)
def similarity(a: str, b: str) -> float:
    """1.0 for equal units; fuzzy ratio for words; exact only for single chars."""
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    if len(a) == 1 or len(b) == 1:
        return 0.0
    return _similarity(a, b)
