"""Dev-only `psql` backend (`LYRIC_WORKER_DB=psql`) when psycopg is not installed.

Same interface as `Database`; each call shells out to `psql` over stdin with
`-v` variables (so values are quoted by psql, never interpolated here).
"""

from __future__ import annotations

import json
import re
import subprocess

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

_NUMERIC = {"max_attempts", "retry_delay_s", "id", "music_id", "version_id",
            "confidence", "duration_ms"}  # fmt: skip


def _bind(sql: str) -> str:
    """`%(name)s` to psql `:name` (numbers, nullable) or `:'name'` (text)."""
    def sub(match: re.Match) -> str:
        name = match.group(1)
        if name == "lines":
            return "NULLIF(:'lines','null')::jsonb"
        if name == "error":
            return "NULLIF(:'error','')"
        return f":{name}" if name in _NUMERIC else f":'{name}'"

    return re.sub(r"%\((\w+)\)s", sub, sql)


class PsqlDatabase:
    def __init__(self, url: str, max_attempts: int, retry_delay_s: float) -> None:
        self._url = url
        self._params = {"max_attempts": max_attempts, "retry_delay_s": retry_delay_s}

    def _query(self, sql: str, params: dict) -> list[list[str]]:
        args = ["psql", self._url, "-X", "-q", "-A", "-t", "-F", "\x1f",
                "-v", "ON_ERROR_STOP=1"]  # fmt: skip
        for key, value in params.items():
            null = "NULL" if key in _NUMERIC else ""
            args += ["-v", f"{key}={null if value is None else value}"]
        proc = subprocess.run(args, input=_bind(sql) + ";", capture_output=True,
                              text=True, timeout=120, check=False)  # fmt: skip
        if proc.returncode != 0:
            raise RuntimeError(f"psql failed: {proc.stderr.strip()[:200]}")
        rows = [r for r in proc.stdout.splitlines() if r and not r.startswith("UPDATE ")]
        return [r.split("\x1f") for r in rows]

    def close(self) -> None:
        """No persistent connection."""

    def sweep_exhausted(self) -> int:
        self._query(build_sweep_sql(), {"max_attempts": self._params["max_attempts"]})
        return 0

    def _job(self, rows: list[list[str]]) -> Job | None:
        if not rows:
            return None
        i, music_id, key, attempts = rows[0]
        return Job(int(i), int(music_id), key, int(attempts))

    def claim(self) -> Job | None:
        return self._job(self._query(build_claim_sql(), self._params))

    def claim_cut(self, cut_key: str) -> Job | None:
        return self._job(self._query(build_claim_cut_sql(), {"cut_key": cut_key}))

    def lyrics(self, music_id: int) -> LyricsRecord | None:
        sql = "SELECT row_to_json(t) FROM (" + SELECT_LYRICS_SQL + ") t"
        rows = self._query(sql, {"music_id": music_id})
        if not rows:
            return None
        d = json.loads(rows[0][0])
        return LyricsRecord(d["lrc"], d["plain"], d["translation_lrc"], d["title"])

    def audio_url(self, version_id: int, music_id: int) -> str | None:
        params = {"version_id": version_id, "music_id": music_id}
        rows = self._query(SELECT_AUDIO_SQL, params)
        return rows[0][0] if rows else None

    def finish(self, job_id: int, outcome: Outcome) -> None:
        lines = [x.to_json() for x in outcome.lines] if outcome.lines else None
        self._query(FINISH_SQL, {
            "id": job_id, "status": outcome.status,
            "lines": json.dumps(lines, ensure_ascii=False),
            "confidence": outcome.confidence, "duration_ms": outcome.duration_ms,
            "error": outcome.error,
        })  # fmt: skip

    def release(self, job_id: int, status: str, error: str) -> None:
        self._query(RELEASE_SQL, {"id": job_id, "status": status, "error": error})
