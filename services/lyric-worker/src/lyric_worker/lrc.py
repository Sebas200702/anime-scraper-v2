"""LRC and plain-text lyric parsing (pure)."""

from __future__ import annotations

import re

from .models import LrcLine

_STAMP = re.compile(r"\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]")


def _stamp_ms(minutes: str, seconds: str, fraction: str | None) -> int:
    ms = 0
    if fraction:
        ms = int(fraction.ljust(3, "0")[:3])
    return (int(minutes) * 60 + int(seconds)) * 1000 + ms


def parse_lrc(text: str) -> list[LrcLine]:
    """Parse LRC into time-sorted lines; metadata tags and blank lines are dropped."""
    lines: list[LrcLine] = []
    for raw in text.splitlines():
        stamps = list(_STAMP.finditer(raw))
        if not stamps:
            continue
        body = _STAMP.sub("", raw).strip()
        if not body:
            continue
        for match in stamps:
            lines.append(LrcLine(_stamp_ms(*match.groups()), body))
    lines.sort(key=lambda line: line.time_ms)
    return lines


def parse_plain(text: str) -> list[str]:
    """Split plain lyrics into non-empty stripped lines."""
    return [line.strip() for line in text.splitlines() if line.strip()]
