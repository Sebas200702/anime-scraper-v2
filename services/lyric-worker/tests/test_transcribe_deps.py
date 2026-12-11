import sys
import tomllib
import types
from pathlib import Path

from lyric_worker.config import Config
from lyric_worker.transcribe import Transcriber

ROOT = Path(__file__).resolve().parents[1]


class _FakeModel:
    calls: list[dict] = []

    def __init__(self, *args, **kwargs) -> None:
        pass

    def transcribe(self, path, **kwargs):
        _FakeModel.calls.append(kwargs)
        return iter([]), None


def _run(monkeypatch, vad: bool | None) -> dict:
    _FakeModel.calls = []
    monkeypatch.setitem(
        sys.modules, "faster_whisper", types.SimpleNamespace(WhisperModel=_FakeModel)
    )
    kwargs = {} if vad is None else {"vad_filter": vad}
    Transcriber("small", "/tmp", 1, 1, **kwargs).transcribe(Path("x.wav"), "ja")
    return _FakeModel.calls[0]


def test_vad_off_by_default(monkeypatch):
    assert _run(monkeypatch, None)["vad_filter"] is False


def test_vad_can_be_enabled(monkeypatch):
    assert _run(monkeypatch, True)["vad_filter"] is True


def test_config_vad_env():
    base = {"DATABASE_URL": "postgres://x"}
    assert Config.from_env(base).whisper_vad is False
    assert Config.from_env({**base, "WHISPER_VAD": "true"}).whisper_vad is True
    assert Config.from_env({**base, "WHISPER_VAD": "false"}).whisper_vad is False


def test_av_is_pinned_below_19():
    project = tomllib.loads((ROOT / "pyproject.toml").read_text())["project"]
    deps = project["dependencies"]
    spec = next(d for d in deps if d.replace(" ", "").startswith("av"))
    assert "<19" in spec.replace(" ", "")
