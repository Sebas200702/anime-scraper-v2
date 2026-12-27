/** What the refill added since the baseline, plus the posters it replaced. */
import type { Client } from 'pg'
import { type StoredRow, selectRows } from '../foreignArtworkCleanup/select.js'
import { BASELINE_TABLES } from './baseline.js'
import type { BadPoster, MediaRow, NewId } from './sql.js'

export const readNewMedia = async (client: Client) =>
  (
    await client.query<MediaRow & { id: number }>(`
      SELECT m.id, m.anime_id AS "animeId", m.media_type AS "mediaType",
        m.src, m.size, m.source, m.priority, m.language, m.width, m.height
      FROM public.anime_media m
      WHERE NOT EXISTS (SELECT 1 FROM ${BASELINE_TABLES.media} b
        WHERE b.anime_id = m.anime_id AND b.media_type = m.media_type
          AND b.src = m.src)
      ORDER BY m.anime_id, m.media_type, m.src`)
  ).rows

const newIds = (p: 'tvdb' | 'tmdb') => `
  SELECT x.anime_id AS "animeId", '${p}' AS provider, x.${p}_id AS "newId",
    f.previous_id AS "wrongId"
  FROM public.anime_external_ids x
  LEFT JOIN ${BASELINE_TABLES.ids} b ON b.anime_id = x.anime_id
  LEFT JOIN ingest.external_id_foreign_removed_20261226 f
    ON f.anime_id = x.anime_id AND f.provider = '${p}'
  WHERE x.${p}_id IS NOT NULL AND x.${p}_id IS DISTINCT FROM b.${p}_id`

export const readNewIds = async (client: Client) =>
  (
    await client.query<NewId>(
      `${newIds('tvdb')} UNION ALL ${newIds('tmdb')} ORDER BY 1, 2`
    )
  ).rows

/**
 * Foreign posters the cleanup kept as the last one, for anime that have
 * another poster now.
 */
export const readBadPosters = async (
  client: Client,
  entries: { malId: number; verdict: string; mediaIds: number[] }[]
): Promise<BadPoster[]> => {
  const ids = [...new Set(entries.map((entry) => entry.malId))]
  const rows = await client.query<StoredRow>(
    `SELECT id, anime_id AS "animeId", media_type AS "mediaType", source, src
      FROM public.anime_media
      WHERE media_type = 'poster' AND anime_id = ANY($1)`,
    [ids]
  )
  const stored = new Map(rows.rows.map((row) => [row.id, row]))
  const bad = selectRows(entries, stored).rows
  const badIds = new Set(bad.map((row) => row.id))
  const replaced = new Set(
    rows.rows.filter((row) => !badIds.has(row.id)).map((row) => row.animeId)
  )
  return bad
    .filter((row) => replaced.has(row.animeId))
    .map(({ animeId, source, src }) => ({ animeId, source, src }))
}
