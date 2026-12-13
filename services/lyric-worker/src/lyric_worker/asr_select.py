"""Pick the ASR and translation backends from the configuration."""

from __future__ import annotations

import importlib.util

from .config import Config
from .transcribe import Transcriber
from .transcribe_whispercpp import WhisperCppTranscriber
from .translate import Translator
from .translate_cut import CachedTranslator
from .translate_http import HttpTranslator


def make_transcriber(cfg: Config):
    """faster-whisper when installed (default), else whisper.cpp; env can force."""
    use_cpp = cfg.asr == "whispercpp" or (
        cfg.asr == "auto" and importlib.util.find_spec("faster_whisper") is None
    )
    if use_cpp:
        return WhisperCppTranscriber(
            cfg.whisper_threads, max(cfg.whisper_beam_size, 5), cfg.whisper_timeout_s
        )
    return Transcriber(
        cfg.whisper_model, cfg.model_cache_dir, cfg.whisper_threads,
        cfg.whisper_beam_size, cfg.whisper_vad,
    )  # fmt: skip


def make_translator(cfg: Config):
    """NLLB when ctranslate2 is installed, else the HTTP provider, else none."""
    if importlib.util.find_spec("ctranslate2") is not None:
        inner = Translator(cfg.translate_repo, cfg.model_cache_dir, cfg.translate_threads)
    elif cfg.translate_url:
        inner = HttpTranslator(cfg.translate_url, cfg.translate_api_key)
    else:
        return None
    return CachedTranslator(inner, cfg.translate_cache or None)
