/**
 * @module lyric-aligner/db/sql
 * SQL statements (node-postgres `$n` parameters). Claim is one atomic
 * statement.
 */

/**
 * Claim one pending cut; a retry waits `retryDelayS` since its last attempt.
 * Fresh rows go first, the most recently requested on top: the web app bumps
 * `updated_at` of a pending, never-attempted cut each time it is asked for.
 * Cuts nobody requested (the feeder stamps them with an old `updated_at`)
 * fall back to the popularity of their anime, most popular first.
 * Params: `$1` max attempts, `$2` retry delay seconds.
 */
export const CLAIM_SQL = `
UPDATE music_lyric_cut
SET attempts = attempts + 1, updated_at = now()
WHERE id = (
  SELECT id FROM music_lyric_cut
  WHERE status = 'pending'
    AND attempts < $1
    AND (attempts = 0
         OR updated_at <= now() - make_interval(secs => $2::double precision))
  ORDER BY (attempts > 0), updated_at DESC,
    (SELECT min(a.popularity_rank) FROM anime_music am
       JOIN anime a ON a.mal_id = am.anime_id
       WHERE am.music_id = music_lyric_cut.music_id) ASC NULLS LAST,
    id DESC
  FOR UPDATE SKIP LOCKED
  LIMIT 1
)
RETURNING id, music_id AS "musicId", cut_key AS "cutKey", attempts`

/** Fail pending rows that exhausted their attempts. Param: `$1` max. */
export const SWEEP_SQL = `
UPDATE music_lyric_cut
SET status = 'failed', error = coalesce(error, 'max attempts exceeded'),
    updated_at = now()
WHERE status = 'pending' AND attempts >= $1`

/** One specific cut row. Param: `$1` cut key. */
export const SELECT_CUT_SQL = `
SELECT id, music_id AS "musicId", cut_key AS "cutKey", status, attempts,
       confidence, lines
FROM music_lyric_cut WHERE cut_key = $1 ORDER BY id LIMIT 1`

/** Lyrics of a track. Param: `$1` music id. */
export const SELECT_LYRICS_SQL = `
SELECT l.lrc, l.plain, l.translation_lrc AS "translationLrc", m.title
FROM music_lyrics l LEFT JOIN music m ON m.id = l.music_id
WHERE l.music_id = $1`

/** Audio URL of a cut version. Params: `$1` version id, `$2` music id. */
export const SELECT_AUDIO_SQL = `
SELECT coalesce(r.audio_url, r.video_url) AS url
FROM music_version v
JOIN music_resolution r ON r.music_version_id = v.version_id
WHERE v.version_id = $1 AND v.music_id = $2
  AND (r.audio_url IS NOT NULL OR r.video_url IS NOT NULL)
ORDER BY (r.audio_url IS NULL), r.id
LIMIT 1`

/** Store a result. Params: id, status, lines (json text), confidence, ms, error. */
export const FINISH_SQL = `
UPDATE music_lyric_cut
SET status = $2, lines = $3::jsonb, confidence = $4, duration_ms = $5,
    error = $6, updated_at = now()
WHERE id = $1`

/** Release a row with an error. Params: id, status, error. */
export const RELEASE_SQL = `
UPDATE music_lyric_cut SET status = $2, error = $3, updated_at = now()
WHERE id = $1`

/** Aligned cuts of a track. Param: `$1` music id. */
export const SELECT_CUTS_OF_MUSIC_SQL = `
SELECT id, music_id AS "musicId", cut_key AS "cutKey", status, attempts,
       confidence, lines
FROM music_lyric_cut
WHERE music_id = $1 AND status = 'aligned' AND lines IS NOT NULL ORDER BY id`

/** Replace the lines of a cut, nothing else. Params: id, lines (json text). */
export const UPDATE_CUT_LINES_SQL = `
UPDATE music_lyric_cut SET lines = $2::jsonb, updated_at = now()
WHERE id = $1`

/** Aligned and plain cuts with stored lines (translation repair scan). */
export const SELECT_REPAIRABLE_CUTS_SQL = `
SELECT id, music_id AS "musicId", cut_key AS "cutKey", status, attempts,
       confidence, lines
FROM music_lyric_cut
WHERE status IN ('aligned', 'plain') AND lines IS NOT NULL ORDER BY id`
