"""Worker settings read from the environment."""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass


@dataclass(frozen=True)
class Config:
    database_url: str
    align_threshold: float = 0.6
    min_matched_lines: int = 3
    max_attempts: int = 3
    retry_delay_s: float = 120.0
    poll_min_s: float = 5.0
    poll_max_s: float = 60.0
    whisper_model: str = "small"
    whisper_threads: int = 2
    whisper_beam_size: int = 3
    whisper_vad: bool = False
    translate_repo: str = "JustFrederik/nllb-200-distilled-600M-ct2-int8"
    translate_threads: int = 2
    translate_langs: tuple[str, ...] = ("es", "en")
    model_cache_dir: str = "/models"
    max_audio_mb: int = 40
    max_audio_seconds: int = 300
    download_timeout_s: float = 60.0
    log_level: str = "INFO"
    asr: str = "auto"  # auto | whispercpp | faster-whisper
    align_mode: str = "global"  # global | greedy (legacy fallback)
    global_threshold: float = 0.55
    whisper_timeout_s: float = 900.0
    translate_url: str = ""
    translate_api_key: str = ""
    translate_cache: str = ""

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> Config:
        env = os.environ if env is None else env
        url = env.get("DATABASE_URL", "").strip()
        if not url:
            raise ValueError("DATABASE_URL is required")
        defaults = cls(database_url=url)

        def num(name: str, default, cast):
            raw = env.get(name)
            return default if raw in (None, "") else cast(raw)

        langs = env.get("TRANSLATE_LANGS")
        return cls(
            database_url=url,
            align_threshold=num("ALIGN_THRESHOLD", defaults.align_threshold, float),
            min_matched_lines=num("MIN_MATCHED_LINES", defaults.min_matched_lines, int),
            max_attempts=num("MAX_ATTEMPTS", defaults.max_attempts, int),
            retry_delay_s=num("RETRY_DELAY_S", defaults.retry_delay_s, float),
            poll_min_s=num("POLL_MIN_S", defaults.poll_min_s, float),
            poll_max_s=num("POLL_MAX_S", defaults.poll_max_s, float),
            whisper_model=env.get("WHISPER_MODEL") or defaults.whisper_model,
            whisper_threads=num("WHISPER_THREADS", defaults.whisper_threads, int),
            whisper_beam_size=num("WHISPER_BEAM_SIZE", defaults.whisper_beam_size, int),
            whisper_vad=env.get("WHISPER_VAD", "").strip().lower()
            in ("1", "true", "yes", "on"),
            translate_repo=env.get("TRANSLATE_REPO") or defaults.translate_repo,
            translate_threads=num("TRANSLATE_THREADS", defaults.translate_threads, int),
            translate_langs=tuple(x.strip() for x in langs.split(",") if x.strip())
            if langs is not None
            else defaults.translate_langs,
            model_cache_dir=env.get("MODEL_CACHE_DIR") or defaults.model_cache_dir,
            max_audio_mb=num("MAX_AUDIO_MB", defaults.max_audio_mb, int),
            max_audio_seconds=num("MAX_AUDIO_SECONDS", defaults.max_audio_seconds, int),
            download_timeout_s=num(
                "DOWNLOAD_TIMEOUT_S", defaults.download_timeout_s, float
            ),
            log_level=env.get("LOG_LEVEL") or defaults.log_level,
            asr=(env.get("LYRIC_WORKER_ASR") or defaults.asr).strip().lower(),
            align_mode=(env.get("LYRIC_WORKER_ALIGN") or defaults.align_mode)
            .strip().lower(),
            global_threshold=num(
                "ALIGN_THRESHOLD_GLOBAL", defaults.global_threshold, float
            ),
            whisper_timeout_s=num(
                "WHISPER_TIMEOUT_S", defaults.whisper_timeout_s, float
            ),
            translate_url=env.get("LYRICS_TRANSLATION_URL", "").strip(),
            translate_api_key=env.get("LYRICS_TRANSLATION_API_KEY", "").strip(),
            translate_cache=env.get("TRANSLATE_CACHE_PATH", "").strip(),
        )
