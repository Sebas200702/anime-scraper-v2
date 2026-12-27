/** Anime to work on: the cleaned ones first, then gaps, most members first. */
import type { Client } from 'pg'

const AFFECTED = `SELECT anime_id FROM ingest.anime_media_foreign_removed_20261226
  UNION SELECT anime_id FROM ingest.external_id_foreign_removed_20261226
  UNION SELECT anime_id FROM ingest.episode_media_foreign_removed_20261226
  UNION SELECT anime_id FROM ingest.episode_title_foreign_removed_20261226`

const lacks = (types: string[]) =>
  types
    .map(
      (type) => `NOT EXISTS (SELECT 1 FROM public.anime_media m
      WHERE m.anime_id = a.mal_id AND m.media_type = '${type}')`
    )
    .join(' OR ')

const ORDER = 'ORDER BY a.members DESC NULLS LAST, a.mal_id'

const QUERIES = {
  affected: `SELECT a.mal_id FROM anime a
    WHERE a.mal_id IN (${AFFECTED}) ${ORDER}`,
  missing: `SELECT a.mal_id FROM anime a
    WHERE a.mal_id NOT IN (${AFFECTED})
      AND (${lacks(['poster', 'banner', 'background', 'clearlogo'])}) ${ORDER}`,
  // Ids to seed: cleaned, then lacking art, then the rest of the catalogue.
  seed: `SELECT a.mal_id FROM anime a
    LEFT JOIN anime_external_ids x ON x.anime_id = a.mal_id
    WHERE x.tvdb_id IS NULL OR x.tmdb_id IS NULL
    ORDER BY a.mal_id IN (${AFFECTED}) DESC,
      (${lacks(['banner', 'background', 'clearlogo'])}) DESC,
      a.members DESC NULLS LAST, a.mal_id`,
}

export const readTargets = async (client: Client) => {
  const out: Record<string, number[]> = {}
  for (const [name, query] of Object.entries(QUERIES))
    out[name] = (await client.query(query)).rows.map((row) => row.mal_id)
  return out
}
