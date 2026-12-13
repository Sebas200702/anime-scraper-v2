/**
 * @module lyric-aligner/prefetch/select-sql
 * Statement of the lyrics prefetch selection.
 */

/**
 * Songs with NO `music_lyrics` row yet, each with the cut the player plays
 * (lowest version that has a playable resolution) and the best popularity of
 * its anime. Songs without a playable version are left out.
 */
export const PREFETCH_CANDIDATES_SQL = `
SELECT m.id AS "musicId", cut.version_id AS "versionId",
       cut.music_id AS "versionMusicId",
       pop.popularity_rank AS "popularityRank", pop.members
FROM music m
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
WHERE NOT EXISTS (SELECT 1 FROM music_lyrics l WHERE l.music_id = m.id)`
