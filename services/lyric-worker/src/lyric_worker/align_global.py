"""Global lyric alignment for cuts that may be reordered re-edits (pure).

Where the old greedy cursor assumed the cut plays the lyrics in order, this
runs a free-jump Viterbi (see `viterbi.py`) and reads occurrences off the path:
one `{line, start, end, conf}` per stretch of audio sung from one lyric line,
ordered by audio time. A line may occur several times (repeated chorus) or not
at all (the cut skipped it). `cutWindow` is the set of source lines present.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from .models import TranscriptWord
from .tokens import Unit, asr_units, lyric_units
from .viterbi import viterbi

FULL_LENGTH_RATIO = 0.9  # audio >= 90% of the last LRC stamp: trust the stamps
MIN_OCC_COVERAGE = 0.4
WEAK_REPEAT = 0.5
UNCERTAIN_MS_PER_LINE = 800


@dataclass
class GlobalAlignment:
    lines: list[dict] = field(default_factory=list)
    confidence: float = 0.0
    cut_window: list[int] = field(default_factory=list)
    duration_ms: int = 0
    explained: float = 0.0  # share of ASR units explained by the lyrics

    @property
    def matched(self) -> int:
        return len(self.cut_window)


def _spans(path: list[int], emit: list[list[float]], toks: list[Unit]) -> list[dict]:
    spans: list[dict] = []
    for j, k in enumerate(path):
        hit = emit[j][k] > 0
        if spans and spans[-1]["line"] == toks[k].line:
            span = spans[-1]
        else:
            span = {"line": toks[k].line, "pairs": []}
            spans.append(span)
        if hit:
            span["pairs"].append((j, k))
    return spans


def _words(pairs: list[tuple[int, int]], toks: list[Unit], asr: list[Unit],
           line_toks: list[int]) -> list[dict]:  # fmt: skip
    """One entry per lyric unit of the line; unmatched ones are interpolated."""
    found = {k: (asr[j].start, asr[j].end) for j, k in pairs}
    out: list[dict] = []
    for pos, k in enumerate(line_toks):
        if k in found:
            s, e = found[k]
        else:
            before = [(p, found[x][1]) for p, x in enumerate(line_toks) if p < pos and x in found]
            after = [(p, found[x][0]) for p, x in enumerate(line_toks) if p > pos and x in found]
            lo, hi = (before[-1][1] if before else None), (after[0][1] if after else None)
            lo = lo if lo is not None else (hi if hi is not None else 0.0)
            hi = hi if hi is not None else lo
            s = e = lo + (hi - lo) * 0.5
        out.append({"text": toks[k].raw, "startMs": round(s * 1000), "endMs": round(e * 1000)})
    return out


def _occurrences(spans: list[dict], toks: list[Unit], asr: list[Unit]) -> list[dict]:
    by_line: dict[int, list[int]] = {}
    for k, t in enumerate(toks):
        by_line.setdefault(t.line, []).append(k)
    occ = []
    for span in spans:
        pairs, line_toks = span["pairs"], by_line[span["line"]]
        distinct = {k for _, k in pairs}
        coverage = len(distinct) / len(line_toks)
        if len(distinct) < min(2, len(line_toks)) or coverage < MIN_OCC_COVERAGE:
            continue
        start = asr[pairs[0][0]].start
        end = max(asr[pairs[-1][0]].end, start)
        occ.append({"line": span["line"], "start": start, "end": end,
                    "conf": round(coverage, 2), "pairs": pairs,
                    "words": _words(pairs, toks, asr, line_toks)})  # fmt: skip
    strong = {o["line"] for o in occ if o["conf"] >= WEAK_REPEAT}
    # a weak partial hit of a line heard properly elsewhere is a false repeat
    return [o for o in occ if o["conf"] >= WEAK_REPEAT or o["line"] not in strong]


def _uncertain(occ: list[dict], texts: list[str], present: set[int]) -> list[dict]:
    """Unsung-looking lines between two consecutive occurrences with a gap."""
    out = []
    for a, b in zip(occ, occ[1:]):
        missing = [i for i in range(a["line"] + 1, b["line"]) if i not in present]
        gap = (b["start"] - a["end"]) * 1000
        if not missing or b["line"] - a["line"] != len(missing) + 1:
            continue
        if gap < UNCERTAIN_MS_PER_LINE * len(missing):
            continue
        step = gap / len(missing)
        for n, i in enumerate(missing):
            t = a["end"] * 1000 + step * n
            out.append({"timeMs": round(t), "endMs": round(t + step), "text": texts[i],
                        "sourceIndex": i, "confidence": 0.0, "uncertain": True})  # fmt: skip
    return out


def align_global(
    texts: list[str], times_ms: list[int], words: list[TranscriptWord],
    duration_ms: int, include_uncertain: bool = False,
) -> GlobalAlignment:  # fmt: skip
    toks, asr = lyric_units(texts), asr_units(words)
    if not toks or not asr:
        return GlobalAlignment(duration_ms=duration_ms)
    last = times_ms[-1] if times_ms else 0
    full = bool(times_ms) and last > 0 and duration_ms >= FULL_LENGTH_RATIO * last
    path, emit = viterbi(asr, toks, [t / 1000 for t in times_ms] if full else None,
                         duration_ms / 1000)  # fmt: skip
    explained = sum(1 for j, k in enumerate(path) if emit[j][k] > 0) / len(asr)
    occ = _occurrences(_spans(path, emit, toks), toks, asr)
    if not occ:
        return GlobalAlignment(duration_ms=duration_ms, explained=round(explained, 2))
    occ.sort(key=lambda o: o["start"])
    lines = [
        {"timeMs": round(o["start"] * 1000), "endMs": round(o["end"] * 1000),
         "text": texts[o["line"]], "sourceIndex": o["line"],
         "confidence": o["conf"], "words": o["words"]}
        for o in occ
    ]  # fmt: skip
    present = {o["line"] for o in occ}
    if include_uncertain:
        lines += _uncertain(occ, texts, present)
        lines.sort(key=lambda x: x["timeMs"])
    mean_conf = sum(o["conf"] for o in occ) / len(occ)
    return GlobalAlignment(lines, round(0.5 * explained + 0.5 * mean_conf, 2),
                           sorted(present), duration_ms, round(explained, 2))  # fmt: skip
