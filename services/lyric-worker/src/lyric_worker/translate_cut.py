"""Translations of a cut: stored source lines follow `sourceIndex`, rest by MT.

Only the lines that survived the cut are translated, once per source line (a
repeated chorus costs one call), and every occurrence inherits the result.
"""

from __future__ import annotations

import hashlib
import json
import logging
from pathlib import Path

from .models import LyricsRecord
from .lrc import parse_lrc
from .translate import pair_translation_lines

log = logging.getLogger(__name__)


def script_lang(text: str) -> str | None:
    """`zh` (Han, no kana), `en` (plain ascii) or None when unclear."""
    han = sum("一" <= c <= "鿿" for c in text)
    kana = sum("぀" <= c <= "ヿ" for c in text)
    letters = [c for c in text if c.isalpha()]
    if han and not kana and han >= len(letters) * 0.6:
        return "zh"
    if letters and sum(c.isascii() for c in letters) / len(letters) >= 0.9:
        return "en"
    return None


def is_latin(text: str) -> bool:
    return script_lang(text) == "en"


def stored_by_index(lyrics: LyricsRecord, times_all: list[int],
                    indices: list[int]) -> dict[str, dict[int, str]]:  # fmt: skip
    """Provider translation (e.g. netease zh) paired to source lines by time."""
    if not lyrics.translation_lrc or not times_all:
        return {}
    paired = pair_translation_lines(
        [times_all[i] for i in indices], parse_lrc(lyrics.translation_lrc)
    )
    out: dict[str, dict[int, str]] = {}
    for index, text in zip(indices, paired):
        code = script_lang(text) if text else None
        if code:
            out.setdefault(code, {})[index] = text  # type: ignore[index]
    return out


class CachedTranslator:
    """Per-(text, language pair) cache around any translator, JSON-persisted."""

    def __init__(self, inner, path: str | None = None) -> None:
        self._inner, self._path = inner, Path(path) if path else None
        self._cache: dict[str, str] = {}
        if self._path and self._path.exists():
            try:
                self._cache = json.loads(self._path.read_text())
            except (OSError, ValueError):
                log.warning("translation cache unreadable: %s", self._path)

    @staticmethod
    def _key(text: str, src: str, dst: str) -> str:
        return hashlib.sha1(f"{src}>{dst}:{text}".encode()).hexdigest()

    def translate(self, lines: list[str], src: str, dst: str) -> list[str]:
        keys = [self._key(t, src, dst) for t in lines]
        todo = [i for i, k in enumerate(keys) if k not in self._cache]
        if todo:
            fresh = self._inner.translate([lines[i] for i in todo], src, dst)
            for i, text in zip(todo, fresh, strict=True):
                self._cache[keys[i]] = text
            self._save()
        return [self._cache[k] for k in keys]

    def _save(self) -> None:
        if not self._path:
            return
        try:
            self._path.parent.mkdir(parents=True, exist_ok=True)
            self._path.write_text(json.dumps(self._cache, ensure_ascii=False))
        except OSError:
            log.warning("translation cache not writable: %s", self._path)

    def close(self) -> None:
        self._inner.close()


def translate_indices(
    indices: list[int], texts_all: list[str], times_all: list[int],
    lyrics: LyricsRecord, lang: str, targets: tuple[str, ...], translator,
) -> dict[str, dict[int, str]]:  # fmt: skip
    """`{target or 'translation': {sourceIndex: text}}` for the unique `indices`."""
    unique = sorted(set(indices))
    stored = stored_by_index(lyrics, times_all, unique)
    out: dict[str, dict[int, str]] = {}
    if "zh" in stored:
        out["translation"] = stored["zh"]
    for target in targets:
        if target == lang:
            continue
        result = dict(stored.get(target, {}) if target == "en" else {})
        for i in unique:
            if target == "en" and i not in result and is_latin(texts_all[i]):
                result[i] = texts_all[i]  # already readable, nothing to translate
        todo = [i for i in unique if i not in result]
        if todo:
            done = translator.translate([texts_all[i] for i in todo], lang, target)
            result.update(zip(todo, done, strict=True))
        out[target] = result
    return out
