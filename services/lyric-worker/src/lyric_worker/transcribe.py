"""faster-whisper transcription with word timestamps; model freed after use."""

from __future__ import annotations

import gc
from pathlib import Path

from .models import TranscriptWord


class Transcriber:
    def __init__(
        self, model: str, cache_dir: str, threads: int, beam: int,
        vad_filter: bool = False,
    ) -> None:  # fmt: skip
        self._model_name, self._cache = model, cache_dir
        self._threads, self._beam = threads, beam
        self._vad = vad_filter
        self._model = None

    def transcribe(self, wav: Path, language: str) -> list[TranscriptWord]:
        if self._model is None:
            from faster_whisper import WhisperModel

            self._model = WhisperModel(
                self._model_name,
                device="cpu",
                compute_type="int8",
                cpu_threads=self._threads,
                download_root=self._cache,
            )
        segments, _info = self._model.transcribe(
            str(wav),
            language=language,
            beam_size=self._beam,
            word_timestamps=True,
            vad_filter=self._vad,
            condition_on_previous_text=False,
        )
        words: list[TranscriptWord] = []
        for segment in segments:
            for word in segment.words or []:
                words.append(TranscriptWord(word.word, word.start, word.end))
        return words

    def close(self) -> None:
        self._model = None
        gc.collect()
