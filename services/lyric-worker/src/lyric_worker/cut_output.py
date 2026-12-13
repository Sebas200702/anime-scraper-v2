"""Output lines of a cut: romaji and translations mapped by `sourceIndex`."""

from __future__ import annotations

import logging
from collections.abc import Callable

from .config import Config
from .models import LyricsRecord, OutputLine
from .romaji import to_romaji
from .translate_cut import translate_indices

log = logging.getLogger(__name__)


def build_output(
    lines: list[dict], lang: str, cfg: Config, lyrics: LyricsRecord,
    texts_all: list[str], times_all: list[int], make_translator: Callable,
) -> list[OutputLine]:  # fmt: skip
    translations: dict[str, dict[int, str]] = {}
    translator = make_translator()
    if translator is not None:
        try:
            translations = translate_indices(
                [x["sourceIndex"] for x in lines], texts_all, times_all, lyrics,
                lang, cfg.translate_langs, translator,
            )  # fmt: skip
        except Exception:  # best-effort; keep alignment + romaji
            log.exception("translation failed")
        finally:
            translator.close()

    def romaji(text: str) -> str | None:
        if lang != "ja":
            return None
        try:
            return to_romaji(text)
        except ImportError:  # pykakasi missing: the web app romanizes on read
            return None

    def tr(key: str, index: int) -> str | None:
        return translations.get(key, {}).get(index)

    return [
        OutputLine(
            timeMs=x["timeMs"], text=x["text"],
            romaji=romaji(x["text"]),
            es=tr("es", x["sourceIndex"]), en=tr("en", x["sourceIndex"]),
            translation=tr("translation", x["sourceIndex"]),
            endMs=x.get("endMs"), sourceIndex=x["sourceIndex"],
            confidence=x.get("confidence"), words=x.get("words"),
        )
        for x in lines
    ]  # fmt: skip
