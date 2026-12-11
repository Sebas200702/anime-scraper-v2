"""ES/EN translation with an NLLB CTranslate2 model, loaded lazily and freed."""

from __future__ import annotations

import gc
from pathlib import Path

from .lrc import LrcLine

NLLB_CODES = {"ja": "jpn_Jpan", "ko": "kor_Hang", "en": "eng_Latn", "es": "spa_Latn"}


def build_nllb_source(pieces: list[str], src_code: str) -> list[str]:
    return [src_code, *pieces, "</s>"]


def pair_translation_lines(
    source_times_ms: list[int], translation: list[LrcLine], tolerance_ms: int = 1500
) -> list[str | None]:
    """Translation text nearest in time to each source line, or None."""
    paired: list[str | None] = []
    for stamp in source_times_ms:
        best = min(translation, key=lambda t: abs(t.time_ms - stamp), default=None)
        ok = best is not None and abs(best.time_ms - stamp) <= tolerance_ms
        paired.append(best.text if ok and best is not None else None)
    return paired


def pick_reusable_translation(text: str, lang: str) -> str | None:
    """Reuse a stored translation only when it is clearly English (target `en`)."""
    if lang != "en":
        return None
    letters = [c for c in text if c.isalpha()]
    if letters and sum(c.isascii() for c in letters) / len(letters) >= 0.9:
        return text
    return None


class Translator:
    """One NLLB model; `load()` before use, `close()` frees memory."""

    def __init__(self, repo: str, cache_dir: str, threads: int) -> None:
        self._repo, self._cache, self._threads = repo, cache_dir, threads
        self._translator = None
        self._spm = None

    def load(self) -> None:
        if self._translator is not None:
            return
        import ctranslate2
        import sentencepiece
        from huggingface_hub import snapshot_download

        path = Path(snapshot_download(self._repo, cache_dir=self._cache))
        self._translator = ctranslate2.Translator(
            str(path), device="cpu", compute_type="int8", intra_threads=self._threads
        )
        self._spm = sentencepiece.SentencePieceProcessor(
            model_file=str(next(path.glob("*.model")))
        )

    def translate(self, lines: list[str], src: str, dst: str) -> list[str]:
        self.load()
        assert self._translator is not None and self._spm is not None
        if not lines:
            return []
        sources = [
            build_nllb_source(self._spm.encode(line, out_type=str), NLLB_CODES[src])
            for line in lines
        ]
        prefix = [[NLLB_CODES[dst]] for _ in lines]
        results = self._translator.translate_batch(
            sources,
            target_prefix=prefix,
            beam_size=2,
            max_batch_size=8,
            max_decoding_length=128,
        )
        out = []
        for result in results:
            tokens = result.hypotheses[0]
            if tokens and tokens[0] == NLLB_CODES[dst]:
                tokens = tokens[1:]
            out.append(self._spm.decode(tokens).strip())
        return out

    def close(self) -> None:
        self._translator = None
        self._spm = None
        gc.collect()
