import pytest

from lyric_worker.config import Config
from lyric_worker.language import detect_language
from lyric_worker.worker import next_delay


def test_config_requires_database_url():
    with pytest.raises(ValueError):
        Config.from_env({})


def test_config_defaults_and_overrides():
    cfg = Config.from_env({"DATABASE_URL": "postgres://x", "ALIGN_THRESHOLD": "0.7",
                           "TRANSLATE_LANGS": "en"})  # fmt: skip
    assert cfg.align_threshold == 0.7
    assert cfg.translate_langs == ("en",)
    assert cfg.whisper_model == "small" and cfg.whisper_threads == 2


def test_idle_backoff_doubles_and_caps_then_resets():
    cfg = Config(database_url="x")
    delays = []
    d = cfg.poll_min_s
    for _ in range(6):
        d = next_delay(d, False, cfg)
        delays.append(d)
    assert delays == [10, 20, 40, 60, 60, 60]
    assert next_delay(60, True, cfg) == cfg.poll_min_s


def test_detect_language():
    assert detect_language(["夜に駆ける"]) == "ja"
    assert detect_language(["Hello my friend, how are you"]) == "en"
    assert detect_language(["안녕하세요 사랑"]) == "ko"
    assert detect_language([]) == "ja"
