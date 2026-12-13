"""Download a cut and decode it to 16 kHz mono WAV."""

from __future__ import annotations

import subprocess
import wave
from pathlib import Path

try:
    import httpx
except ImportError:  # dev machines without the worker deps: stdlib fallback
    httpx = None


class PermanentError(Exception):
    """A failure that retrying cannot fix."""


def _download_stdlib(url: str, dest: Path, max_bytes: int, timeout_s: float) -> None:
    import urllib.request

    req = urllib.request.Request(url, headers={"user-agent": "lyric-worker"})
    written = 0
    with urllib.request.urlopen(req, timeout=timeout_s) as resp, dest.open("wb") as out:  # noqa: S310
        while chunk := resp.read(1 << 16):
            written += len(chunk)
            if written > max_bytes:
                raise PermanentError(f"audio larger than {max_bytes} bytes")
            out.write(chunk)


def download(url: str, dest: Path, max_bytes: int, timeout_s: float) -> None:
    """Stream `url` into `dest`, aborting past `max_bytes`."""
    written = 0
    if httpx is None:
        _download_stdlib(url, dest, max_bytes, timeout_s)
        return
    with httpx.stream("GET", url, timeout=timeout_s, follow_redirects=True) as response:
        response.raise_for_status()
        with dest.open("wb") as handle:
            for chunk in response.iter_bytes(1 << 16):
                written += len(chunk)
                if written > max_bytes:
                    raise PermanentError(f"audio larger than {max_bytes} bytes")
                handle.write(chunk)


def decode_to_wav(src: Path, dest: Path, max_seconds: int, timeout_s: float) -> int:
    """ffmpeg to 16 kHz mono WAV; returns the duration in ms."""
    cmd = [
        "ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(src),
        "-vn", "-ac", "1", "-ar", "16000", "-t", str(max_seconds), str(dest),
    ]  # fmt: skip
    proc = subprocess.run(cmd, capture_output=True, timeout=timeout_s, check=False)
    if proc.returncode != 0:
        raise PermanentError(f"ffmpeg failed: {proc.stderr.decode()[:200]}")
    with wave.open(str(dest), "rb") as wav:
        return round(wav.getnframes() / wav.getframerate() * 1000)


def fetch_wav(url: str, workdir: Path, cfg_max_mb: int, max_seconds: int,
              timeout_s: float) -> tuple[Path, int]:  # fmt: skip
    raw, wav = workdir / "source.bin", workdir / "cut.wav"
    download(url, raw, cfg_max_mb * 1024 * 1024, timeout_s)
    duration = decode_to_wav(raw, wav, max_seconds, timeout_s * 2)
    raw.unlink(missing_ok=True)
    return wav, duration
