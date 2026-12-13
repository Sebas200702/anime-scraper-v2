"""PostgreSQL access (psycopg 3). Statements live in `sql.py`."""

from __future__ import annotations

from .models import Job, LyricsRecord, Outcome
from .sql import (
    FINISH_SQL,
    RELEASE_SQL,
    SELECT_AUDIO_SQL,
    SELECT_LYRICS_SQL,
    build_claim_cut_sql,
    build_claim_sql,
    build_sweep_sql,
)


class Database:
    def __init__(self, url: str, max_attempts: int, retry_delay_s: float) -> None:
        import psycopg

        self._conn = psycopg.connect(url, autocommit=True)
        self._params = {"max_attempts": max_attempts, "retry_delay_s": retry_delay_s}
        self._claim, self._sweep = build_claim_sql(), build_sweep_sql()

    def close(self) -> None:
        self._conn.close()

    def sweep_exhausted(self) -> int:
        with self._conn.cursor() as cur:
            cur.execute(self._sweep, {"max_attempts": self._params["max_attempts"]})
            return cur.rowcount

    def claim(self) -> Job | None:
        with self._conn.cursor() as cur:
            cur.execute(self._claim, self._params)
            row = cur.fetchone()
        return Job(*row) if row else None

    def claim_cut(self, cut_key: str) -> Job | None:
        with self._conn.cursor() as cur:
            cur.execute(build_claim_cut_sql(), {"cut_key": cut_key})
            row = cur.fetchone()
        return Job(*row) if row else None

    def lyrics(self, music_id: int) -> LyricsRecord | None:
        with self._conn.cursor() as cur:
            cur.execute(SELECT_LYRICS_SQL, {"music_id": music_id})
            row = cur.fetchone()
        return LyricsRecord(*row) if row else None

    def audio_url(self, version_id: int, music_id: int) -> str | None:
        with self._conn.cursor() as cur:
            cur.execute(
                SELECT_AUDIO_SQL, {"version_id": version_id, "music_id": music_id}
            )
            row = cur.fetchone()
        return row[0] if row else None

    def finish(self, job_id: int, outcome: Outcome) -> None:
        from psycopg.types.json import Jsonb

        lines = [line.to_json() for line in outcome.lines] if outcome.lines else None
        with self._conn.cursor() as cur:
            cur.execute(
                FINISH_SQL,
                {
                    "id": job_id,
                    "status": outcome.status,
                    "lines": Jsonb(lines) if lines is not None else None,
                    "confidence": outcome.confidence,
                    "duration_ms": outcome.duration_ms,
                    "error": outcome.error,
                },
            )

    def release(self, job_id: int, status: str, error: str) -> None:
        with self._conn.cursor() as cur:
            cur.execute(RELEASE_SQL, {"id": job_id, "status": status, "error": error})
