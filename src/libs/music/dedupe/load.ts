import { sql } from 'drizzle-orm'
import { db } from '../../db.js'
import type { TrackRow } from './types.js'

/** Todas las pistas con artistas, animes y conteos de hijos. */
export const loadTracks = async (): Promise<TrackRow[]> => {
  const res = await db.execute(sql`
    SELECT m.id, m.title, m.type,
      COALESCE((SELECT array_agg(a.name) FROM music_artist ma
        JOIN artist a ON a.id = ma.artist_id WHERE ma.music_id = m.id),
        '{}') AS artists,
      COALESCE((SELECT array_agg(am.anime_id) FROM anime_music am
        WHERE am.music_id = m.id), '{}') AS "animeIds",
      (SELECT count(*)::int FROM music_media x WHERE x.music_id = m.id) AS media,
      (SELECT count(*)::int FROM music_stream x WHERE x.music_id = m.id) AS streams,
      (SELECT count(*)::int FROM music_version x WHERE x.music_id = m.id) AS versions
    FROM music m ORDER BY m.id`)
  return res.rows as unknown as TrackRow[]
}
