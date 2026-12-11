"""Status decisions (pure)."""

from __future__ import annotations


def decide_status(
    confidence: float, matched: int, threshold: float, min_matched: int
) -> str:
    """`aligned` only when confident and enough lines were placed, else `plain`."""
    if confidence >= threshold and matched >= min_matched:
        return "aligned"
    return "plain"


def next_state_on_error(
    attempts: int, max_attempts: int, permanent: bool = False
) -> str:
    """`pending` while retries remain, `failed` when exhausted or permanent."""
    if permanent or attempts >= max_attempts:
        return "failed"
    return "pending"
