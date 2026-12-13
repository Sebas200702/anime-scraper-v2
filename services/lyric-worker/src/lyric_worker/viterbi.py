"""Free-jump Viterbi of ASR units over lyric units (pure).

The cut may be a re-edit of the song (sections reordered or repeated), so the
path may leap to any lyric line start for a fixed penalty instead of staying
monotonic. `prior` adds a weak pull toward the original LRC time.
"""

from __future__ import annotations

from .tokens import Unit, similarity

NEG = -1e9
MATCH_MIN = 0.7


def emission(asr: Unit, lyric: Unit) -> float:
    s = similarity(asr.norm, lyric.norm)
    return 1.0 + 2 * (s - MATCH_MIN) / (1 - MATCH_MIN) if s >= MATCH_MIN else -1.0


def viterbi(
    words: list[Unit], toks: list[Unit], times_s: list[float] | None = None,
    duration_s: float = 0.0, jump: float = -1.5, extra: float = -0.6,
    skip: float = -0.4, prior_weight: float = 0.5,
) -> tuple[list[int], list[list[float]]]:  # fmt: skip
    """Best lyric-unit index per ASR unit and the emission matrix."""
    n, m = len(toks), len(words)
    firsts = {k for k, t in enumerate(toks) if k == 0 or toks[k - 1].line != t.line}
    use_prior = bool(times_s) and duration_s > 0

    def score(j: int, k: int) -> float:
        base = emission(words[j], toks[k])
        if not use_prior:
            return base
        dev = abs(times_s[toks[k].line] - words[j].start) / duration_s  # type: ignore[index]
        return base - prior_weight * min(dev, 1.5)

    emit = [[score(j, k) for k in range(n)] for j in range(m)]
    value = [emit[0][k] + (0 if k in firsts else -2) for k in range(n)]
    back: list[list[int]] = [[k for k in range(n)]]
    for j in range(1, m):
        best_k = max(range(n), key=value.__getitem__)
        best_v = value[best_k]
        nxt, ptr = [NEG] * n, [0] * n
        for k in range(n):
            cands = [(value[k] + extra, k)]
            for step in (1, 2, 3):
                if k >= step:
                    cands.append((value[k - step] + skip * (step - 1), k - step))
            cands.append((best_v + jump + (0 if k in firsts else -1.0), best_k))
            v, pk = max(cands)
            nxt[k], ptr[k] = v + emit[j][k], pk
        value = nxt
        back.append(ptr)
    k = max(range(n), key=value.__getitem__)
    path = [0] * m
    for j in range(m - 1, -1, -1):
        path[j] = k
        k = back[j][k]
    return path, emit
