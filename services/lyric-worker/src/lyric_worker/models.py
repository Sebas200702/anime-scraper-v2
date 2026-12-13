"""Plain data carriers shared across the pipeline."""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class LrcLine:
    time_ms: int
    text: str


@dataclass(frozen=True)
class TranscriptWord:
    text: str
    start: float  # seconds
    end: float  # seconds


@dataclass(frozen=True)
class AlignedLine:
    time_ms: int
    text: str
    source_index: int = -1


@dataclass(frozen=True)
class AlignmentResult:
    lines: list[AlignedLine]
    matched: int
    confidence: float


@dataclass
class Job:
    """One claimed `music_lyric_cut` row."""

    id: int
    music_id: int
    cut_key: str
    attempts: int


@dataclass
class LyricsRecord:
    lrc: str | None
    plain: str | None
    translation_lrc: str | None
    title: str | None = None


@dataclass
class OutputLine:
    timeMs: int
    text: str
    romaji: str | None = None
    es: str | None = None
    en: str | None = None
    # Additive fields of the global aligner (all optional for the web app).
    endMs: int | None = None
    sourceIndex: int | None = None
    confidence: float | None = None
    words: list[dict] | None = None
    translation: str | None = None  # provider translation (zh, ...) by language

    def to_json(self) -> dict:
        data: dict = {"timeMs": self.timeMs, "text": self.text}
        for key in ("endMs", "sourceIndex", "confidence", "romaji", "es", "en",
                    "translation", "words"):  # fmt: skip
            value = getattr(self, key)
            if value is not None and value != "":
                data[key] = value
        return data


@dataclass
class Outcome:
    status: str
    lines: list[OutputLine] = field(default_factory=list)
    confidence: float | None = None
    duration_ms: int | None = None
    error: str | None = None
