"""Place lyric lines inside a TV-size cut by fuzzy matching a transcript (pure).

The cut is not always the start of the song, so every lyric line is a possible
start of the window; the start with the best score wins.
"""

from __future__ import annotations

from dataclasses import dataclass

from rapidfuzz import fuzz

from .models import AlignedLine, AlignmentResult, TranscriptWord
from .normalize import normalize

MIN_LINE_SCORE = 60.0
MIN_LINE_CHARS = 2


@dataclass(frozen=True)
class Stream:
    """Normalized transcript as a char stream with a start time per char."""

    text: str
    times_ms: list[int]


def build_stream(words: list[TranscriptWord]) -> Stream:
    chars: list[str] = []
    times: list[int] = []
    for word in words:
        norm = normalize(word.text)
        if not norm:
            continue
        span = max(word.end - word.start, 0.0)
        for index, char in enumerate(norm):
            chars.append(char)
            times.append(round((word.start + span * index / len(norm)) * 1000))
    return Stream("".join(chars), times)


def confidence_of(matched: int, window: int, mean_score: float) -> float:
    """Matched-line ratio of the window times the mean match score (0..1)."""
    if window <= 0 or matched <= 0:
        return 0.0
    return round(matched / window * mean_score, 4)


@dataclass(frozen=True)
class _Match:
    index: int
    start_char: int
    end_char: int
    score: float  # 0..1


def _match_line(line_norm: str, stream: Stream, cursor: int, min_score: float):
    remaining = stream.text[cursor:]
    if len(line_norm) < MIN_LINE_CHARS or not remaining:
        return None
    hit = fuzz.partial_ratio_alignment(line_norm, remaining)
    score = hit.score
    if len(line_norm) > len(remaining):
        score *= len(remaining) / len(line_norm)
    if score < min_score:
        return None
    return cursor + hit.dest_start, cursor + hit.dest_end, score / 100.0


def _walk(norms: list[str], stream: Stream, first: int, min_score: float):
    cursor = 0
    matches: list[_Match] = []
    for index in range(first, len(norms)):
        found = _match_line(norms[index], stream, cursor, min_score)
        if found is None:
            continue
        start, end, score = found
        matches.append(_Match(index, start, end, score))
        cursor = max(end, cursor + 1)
    return matches


def _quality(matches: list[_Match]) -> float:
    if not matches:
        return 0.0
    window = matches[-1].index - matches[0].index + 1
    mean = sum(m.score for m in matches) / len(matches)
    return confidence_of(len(matches), window, mean) * len(matches)


def align_lines(
    lyric_lines: list[str], stream: Stream, min_score: float = MIN_LINE_SCORE
) -> AlignmentResult:
    """Return the lyric lines found in the cut with start times in cut time."""
    if not lyric_lines or not stream.text:
        return AlignmentResult([], 0, 0.0)
    norms = [normalize(line) for line in lyric_lines]
    best: list[_Match] = []
    best_quality = 0.0
    for first in range(len(norms)):
        matches = _walk(norms, stream, first, min_score)
        quality = _quality(matches)
        if quality > best_quality:
            best, best_quality = matches, quality
    if not best:
        return AlignmentResult([], 0, 0.0)

    times = {m.index: stream.times_ms[m.start_char] for m in best}
    lo, hi = best[0].index, best[-1].index
    placed: list[AlignedLine] = []
    anchors = sorted(times)
    for index in range(lo, hi + 1):
        if index in times:
            placed.append(AlignedLine(times[index], lyric_lines[index], index))
            continue
        before = max(a for a in anchors if a < index)
        after = min(a for a in anchors if a > index)
        span = after - before
        t0, t1 = times[before], times[after]
        stamp = t0 + round((t1 - t0) * (index - before) / span)
        placed.append(AlignedLine(stamp, lyric_lines[index], index))
    # Keep timestamps non-decreasing even if fuzzy anchors overlapped.
    last = 0
    fixed: list[AlignedLine] = []
    for line in placed:
        last = max(last, line.time_ms)
        fixed.append(AlignedLine(last, line.text, line.source_index))
    mean = sum(m.score for m in best) / len(best)
    return AlignmentResult(
        fixed, len(best), confidence_of(len(best), hi - lo + 1, mean)
    )
