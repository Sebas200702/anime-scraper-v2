"""whisper.cpp CLI backend: word timestamps, lyric-seeded prompt, one at a time.

Selected with `LYRIC_WORKER_ASR=whispercpp`. The decoded 16 kHz wav is
band-limited and loudness-normalized first (vocals sit in 120 Hz-6 kHz and
this raised the share of ASR words explained by the lyrics from ~80% to 91% on
the pilot), and the prompt is seeded with the title and first lyric words.
"""

from __future__ import annotations

import fcntl
import json
import os
import re
import subprocess
import tempfile
import time
from pathlib import Path

from .models import TranscriptWord

_HOME = Path.home() / ".cache" / "opencode-voice"
DEFAULT_CLI = str(_HOME / "engines/whisper.cpp/linux-x64/whisper-cli")
DEFAULT_MODEL = str(_HOME / "models/ggml-small.bin")
LOCK_PATH = Path(tempfile.gettempdir()) / "lyric-worker-whisper.lock"
FILTER = "highpass=f=120,lowpass=f=6000,loudnorm"
EXPLAINED_MIN = 0.6  # below this share of lyric-explained words: escalate
_CJK = re.compile(r"[぀-ヿ㐀-鿿]")


def whisper_language(lines: list[str]) -> str:
    """ja/ko/zh/en from the dominant script; `auto` when unsure."""
    text = "".join(lines)
    kana = sum("぀" <= c <= "ヿ" for c in text)
    han = sum("㐀" <= c <= "鿿" for c in text)
    hangul = sum("가" <= c <= "힯" for c in text)
    latin = sum(c.isascii() and c.isalpha() for c in text)
    accented = sum(c.isalpha() and not c.isascii() and c not in "’" for c in text)
    if kana >= 3:
        return "ja"
    if hangul > max(han, latin):
        return "ko"
    if han > latin and han >= 3:
        return "zh"
    if latin > 12 * accented and latin > 0:
        return "en"
    return "auto"


def build_prompt(title: str, lines: list[str], max_words: int = 24) -> str:
    """Title plus the first lyric words: primes spelling, names and language."""
    head = " ".join(" ".join(lines).split()[:max_words])
    return f"{title}. {head}".strip(". ") if title else head


def _segments(payload: dict):
    """(text, start_s, end_s); bytes of a character split across tokens rejoin."""
    pending, begin = b"", 0.0
    for seg in payload.get("transcription", []):
        data = seg.get("text", "").encode("utf-8", "surrogateescape")
        if not pending:
            begin = seg["offsets"]["from"] / 1000
        pending += data
        try:
            text = pending.decode("utf-8")
        except UnicodeDecodeError:
            continue  # half a character: wait for the next token
        pending = b""
        yield text, begin, seg["offsets"]["to"] / 1000


def parse_words(payload: dict) -> list[TranscriptWord]:
    """`-ojf -ml 1` segments to words; unspaced latin pieces merge into one."""
    words: list[TranscriptWord] = []
    for raw, start, end in _segments(payload):
        text = raw.strip()
        if not text or text.startswith("[") or text.startswith("("):
            continue
        glued = words and not raw[:1].isspace() and not _CJK.search(text)
        if glued and not _CJK.search(words[-1].text):
            words[-1] = TranscriptWord(words[-1].text + text, words[-1].start, end)
        else:
            words.append(TranscriptWord(text, start, end))
    return words


class WhisperCppTranscriber:
    """Runs `whisper-cli`; at most one process machine-wide (file lock)."""

    can_escalate: bool

    def __init__(self, threads: int, beam: int, timeout_s: float = 900.0,
                 env: dict[str, str] | None = None) -> None:  # fmt: skip
        env = os.environ if env is None else env
        self._cli = env.get("WHISPER_CLI_PATH") or DEFAULT_CLI
        self._model = env.get("WHISPER_MODEL_PATH") or DEFAULT_MODEL
        self._large = env.get("WHISPER_MODEL_PATH_LARGE") or ""
        self.can_escalate = bool(self._large) and Path(self._large).exists()
        self._threads, self._beam, self._timeout = threads, beam, timeout_s

    def _run(self, cmd: list[str], timeout: float) -> None:
        with LOCK_PATH.open("w") as lock:
            deadline = time.monotonic() + timeout
            while True:
                try:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except BlockingIOError:
                    if time.monotonic() > deadline:
                        raise TimeoutError("whisper lock busy") from None
                    time.sleep(2)
            proc = subprocess.run(cmd, capture_output=True, timeout=timeout, check=False)
        if proc.returncode != 0:
            raise RuntimeError(f"whisper-cli failed: {proc.stderr.decode()[-200:]}")

    def transcribe(self, wav: Path, language: str, prompt: str = "",
                   large: bool = False) -> list[TranscriptWord]:  # fmt: skip
        model = self._large if large and self._large else self._model
        with tempfile.TemporaryDirectory(prefix="whispercpp-") as tmp:
            clean, out = Path(tmp) / "clean.wav", Path(tmp) / "out"
            self._run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(wav),
                       "-af", FILTER, "-ac", "1", "-ar", "16000", str(clean)], 300)  # fmt: skip
            cmd = [self._cli, "-m", model, "-f", str(clean), "-t", str(self._threads),
                   "-bs", str(self._beam), "-l", language, "-ml", "1", "-sow",
                   "-ojf", "-of", str(out)]  # fmt: skip
            if prompt:
                cmd += ["--prompt", prompt]
            self._run(cmd, self._timeout)
            return parse_words(json.loads(out.with_suffix(".json").read_bytes().decode("utf-8", "surrogateescape")))

    def close(self) -> None:
        """Nothing stays loaded between runs; subprocess memory is freed on exit."""
