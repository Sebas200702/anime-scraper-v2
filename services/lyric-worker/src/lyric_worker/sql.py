"""SQL statements (psycopg named parameters). Claim is one atomic statement."""

from __future__ import annotations


def build_claim_sql() -> str:
    """Claim one pending cut; a retry waits `retry_delay_s` since its last attempt.

    Fresh rows go first, the most recently requested on top: the web app bumps
    `updated_at` of a pending, never-attempted cut each time it is asked for, so
    what listeners are playing now is aligned before the backlog.
    """
    return """
UPDATE music_lyric_cut
SET attempts = attempts + 1, updated_at = now()
WHERE id = (
  SELECT id FROM music_lyric_cut
  WHERE status = 'pending'
    AND attempts < %(max_attempts)s
    AND (attempts = 0
         OR updated_at <= now() - make_interval(secs => %(retry_delay_s)s))
  ORDER BY (attempts > 0), updated_at DESC, id DESC
  FOR UPDATE SKIP LOCKED
  LIMIT 1
)
RETURNING id, music_id, cut_key, attempts
""".strip()


def build_claim_cut_sql() -> str:
    """Claim one specific cut (one-shot runs); a finished cut can be redone."""
    return """
UPDATE music_lyric_cut
SET status = 'pending', attempts = attempts + 1, updated_at = now()
WHERE id = (
  SELECT id FROM music_lyric_cut
  WHERE cut_key = %(cut_key)s AND status IN ('pending', 'aligned', 'plain', 'failed')
  ORDER BY id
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
SELECT l.lrc, l.plain, l.translation_lrc, m.title
FROM music_lyrics l LEFT JOIN music m ON m.id = l.music_id
WHERE l.music_id = %(music_id)s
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
