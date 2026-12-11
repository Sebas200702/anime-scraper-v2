"""Romaji transliteration with pykakasi."""

from __future__ import annotations

from functools import lru_cache


@lru_cache(maxsize=1)
def _kakasi():
    import pykakasi

    return pykakasi.kakasi()


def _has_kanji(text: str) -> bool:
    return any("\u4e00" <= char <= "\u9fff" for char in text)


def _is_kana(text: str) -> bool:
    return all("\u3040" <= char <= "\u30ff" for char in text)


def to_romaji(text: str) -> str:
    if not text.strip():
        return ""
    parts: list[str] = []
    previous_orig = ""
    for item in _kakasi().convert(text):
        romaji, orig = item["hepburn"], item["orig"]
        if not romaji:
            continue
        # Okurigana split off a kanji+kana word ("駆け" + "る") stays attached.
        if (
            parts
            and _has_kanji(previous_orig)
            and _is_kana(previous_orig[-1])
            and len(orig) == 1
            and _is_kana(orig)
        ):
            parts[-1] += romaji
        else:
            parts.append(romaji)
        previous_orig = orig
    return " ".join(parts).strip()
