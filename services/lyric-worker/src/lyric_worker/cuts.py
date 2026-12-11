"""`cut_key` parsing (pure)."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class VersionCut:
    version_id: int


@dataclass(frozen=True)
class EpisodeCut:
    anime_id: int
    episode: int
    start_ms: int


def parse_cut_key(cut_key: str) -> VersionCut | EpisodeCut:
    parts = cut_key.split(":")
    try:
        if parts[0] == "version" and len(parts) == 2:
            return VersionCut(int(parts[1]))
        if parts[0] == "episode" and len(parts) == 4:
            return EpisodeCut(int(parts[1]), int(parts[2]), int(parts[3]))
    except ValueError:
        pass
    raise ValueError(f"invalid cut_key: {cut_key!r}")
