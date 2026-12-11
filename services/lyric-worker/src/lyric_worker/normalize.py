"""Text normalization for fuzzy lyric matching (pure)."""

from __future__ import annotations

import unicodedata

_KATA_START, _KATA_END = 0x30A1, 0x30F6


def _fold_kana(char: str) -> str:
    code = ord(char)
    if _KATA_START <= code <= _KATA_END:
        return chr(code - 0x60)
    return char


def normalize(text: str) -> str:
    """NFKC, lowercase, katakana to hiragana, keep only letters and digits."""
    folded = unicodedata.normalize("NFKC", text).lower()
    kept = (
        _fold_kana(char)
        for char in folded
        if unicodedata.category(char)[0] in ("L", "N", "M") or char == "ー"
    )
    return "".join(kept)
