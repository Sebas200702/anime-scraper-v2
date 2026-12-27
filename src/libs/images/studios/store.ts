/** The studios the run looks at. */
import { sql } from 'drizzle-orm'
import { db } from '../../db.js'
import type { StudioRow } from './run.js'

/** `all` also lists those that already have a logo: they claim companies. */
export const loadStudios = async (all = false): Promise<StudioRow[]> =>
  (
    await db.execute(sql`
    SELECT ap.producer_id AS "producerId",
      ARRAY(SELECT title FROM producer_title t WHERE t.producer_id = ap.producer_id
        ORDER BY (t.type = 'Default') DESC, t.id) AS names,
      json_agg(json_build_object('animeId', a.mal_id, 'tmdbId', e.tmdb_id,
        'movie', COALESCE(a.type = 'Movie', false)) ORDER BY a.mal_id) AS anime
    FROM anime_producer ap
    JOIN anime a ON a.mal_id = ap.anime_id
    JOIN anime_external_ids e ON e.anime_id = a.mal_id
    WHERE lower(ap.role) = 'studio' AND e.tmdb_id IS NOT NULL
      AND (${all}::boolean OR NOT EXISTS (SELECT 1 FROM producer_media m
        WHERE m.producer_id = ap.producer_id AND m.media_type = 'logo'))
    GROUP BY ap.producer_id ORDER BY ap.producer_id`)
  ).rows as unknown as StudioRow[]
