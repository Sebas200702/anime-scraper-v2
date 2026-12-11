"""SQL statements (psycopg named parameters). Claim is one atomic statement."""

from __future__ import annotations


def build_claim_sql() -> str:
    """Claim one pending cut; a retry waits `retry_delay_s` since its last attempt."""
    return """
UPDATE music_lyric_cut
SET attempts = attempts + 1, updated_at = now()
WHERE id = (
  SELECT id FROM music_lyric_cut
  WHERE status = 'pending'
    AND attempts < %(max_attempts)s
    AND (attempts = 0
         OR updated_at <= now() - make_interval(secs => %(retry_delay_s)s))
  ORDER BY created_at
  FOR UPDATE SKIP LOCKED
  LIMIT 1
)
RETURNING id, music_id, cut_key, attempts
""".strip()


def build_sweep_sql() -> str:
    """Fail pending rows that exhausted their attempts (e.g. after a crash)."""
    return """
UPDATE music_lyric_cut
SET status = 'failed',
    error = coalesce(error, 'max attempts exceeded'),
    updated_at = now()
WHERE status = 'pending' AND attempts >= %(max_attempts)s
""".strip()


SELECT_LYRICS_SQL = """
SELECT lrc, plain, translation_lrc FROM music_lyrics WHERE music_id = %(music_id)s
""".strip()

SELECT_AUDIO_SQL = """
SELECT coalesce(r.audio_url, r.video_url) AS url
FROM music_version v
JOIN music_resolution r ON r.music_version_id = v.version_id
WHERE v.version_id = %(version_id)s AND v.music_id = %(music_id)s
  AND (r.audio_url IS NOT NULL OR r.video_url IS NOT NULL)
ORDER BY (r.audio_url IS NULL), r.id
LIMIT 1
""".strip()

FINISH_SQL = """
UPDATE music_lyric_cut
SET status = %(status)s, lines = %(lines)s, confidence = %(confidence)s,
    duration_ms = %(duration_ms)s, error = %(error)s, updated_at = now()
WHERE id = %(id)s
""".strip()

RELEASE_SQL = """
UPDATE music_lyric_cut
SET status = %(status)s, error = %(error)s, updated_at = now()
WHERE id = %(id)s
""".strip()
