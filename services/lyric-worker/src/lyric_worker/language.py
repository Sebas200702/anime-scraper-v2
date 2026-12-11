"""Guess the lyric language from its script (pure)."""

from __future__ import annotations

import unicodedata


def detect_language(lines: list[str]) -> str:
    """`ja` (default), `ko` or `en` from the dominant script."""
    kana = hangul = latin = 0
    for char in "".join(lines):
        name = unicodedata.name(char, "")
        if name.startswith(("HIRAGANA", "KATAKANA", "CJK")):
            kana += 1
        elif name.startswith("HANGUL"):
            hangul += 1
        elif name.startswith("LATIN"):
            latin += 1
    if hangul > kana and hangul >= latin:
        return "ko"
    if latin > kana * 2 and latin > hangul:
        return "en"
    return "ja"
