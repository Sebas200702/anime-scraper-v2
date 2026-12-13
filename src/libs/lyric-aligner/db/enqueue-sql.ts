/**
 * @module lyric-aligner/db/enqueue-sql
 * Statements of the popularity queue feeder.
 */

/**
 * `updated_at` of a row the feeder creates. The claim order is "newest
 * `updated_at` first" (the web app bumps it when a user asks for a cut), so
 * feeder rows sit behind every real request and are ordered among themselves
 * by popularity.
 */
export const ENQUEUED_AT = '2000-01-01T00:00:00Z'

/**
 * Songs with synced lyrics and no aligned cut, each with the cut the player
 * plays (lowest version that has a playable resolution) and the best
 * popularity of its anime. Songs without a playable version are left out.
 */
export const CANDIDATES_SQL = `
SELECT m.id AS "musicId", cut.version_id AS "versionId",
       cut.music_id AS "versionMusicId",
       pop.popularity_rank AS "popularityRank", pop.members,
       existing.status AS "existingStatus"
FROM music m
JOIN music_lyrics l ON l.music_id = m.id AND l.synced
JOIN LATERAL (
  SELECT v.version_id, v.music_id FROM music_version v
  WHERE v.music_id = m.id AND EXISTS (
    SELECT 1 FROM music_resolution r
    WHERE r.music_version_id = v.version_id
      AND (r.audio_url IS NOT NULL OR r.video_url IS NOT NULL))
  ORDER BY v.version, v.version_id LIMIT 1
) cut ON true
LEFT JOIN LATERAL (
  SELECT a.popularity_rank, a.members
  FROM anime_music am JOIN anime a ON a.mal_id = am.anime_id
  WHERE am.music_id = m.id AND a.popularity_rank IS NOT NULL
  ORDER BY a.popularity_rank LIMIT 1
) pop ON true
LEFT JOIN music_lyric_cut existing
  ON existing.music_id = m.id AND existing.cut_key = 'version:' || cut.version_id
WHERE NOT EXISTS (
  SELECT 1 FROM music_lyric_cut c
  WHERE c.music_id = m.id AND c.status = 'aligned')`

/** Create a pending row unless the cut exists. Params: music id, cut key. */
export const INSERT_PENDING_SQL = `
INSERT INTO music_lyric_cut (music_id, cut_key, status, created_at, updated_at)
VALUES ($1, $2, 'pending', now(), '${ENQUEUED_AT}')
ON CONFLICT (music_id, cut_key) DO NOTHING`
