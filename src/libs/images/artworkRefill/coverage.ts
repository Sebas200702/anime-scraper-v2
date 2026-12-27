/** Anime with each media type: before the cleanup, after it, and now. */
import type { Client } from 'pg'
import { BASELINE_TABLES } from './baseline.js'

const REMOVED = 'ingest.anime_media_foreign_removed_20261226'
const TYPES = ['poster', 'banner', 'background', 'clearlogo']

export const readCoverage = async (client: Client) => {
  const probe = await client.query('SELECT to_regclass($1) AS t', [
    BASELINE_TABLES.media,
  ])
  // Without a baseline nothing was added yet.
  const clean = probe.rows[0].t ? BASELINE_TABLES.media : 'public.anime_media'
  const types: Record<string, Record<string, number>> = {}
  for (const type of TYPES) {
    const of = (table: string) =>
      `SELECT anime_id FROM ${table} WHERE media_type = '${type}'`
    const lost = `${of(REMOVED)} EXCEPT ${of(clean)}`
    types[type] = (
      await client.query(`SELECT
        (SELECT count(*)::int FROM (${of(clean)} UNION ${of(REMOVED)}) a) AS "beforeCleanup",
        (SELECT count(DISTINCT anime_id)::int FROM ${clean} WHERE media_type = '${type}') AS "afterCleanup",
        (SELECT count(DISTINCT anime_id)::int FROM public.anime_media WHERE media_type = '${type}') AS now,
        (SELECT count(*)::int FROM (${lost}) l) AS lost,
        (SELECT count(*)::int FROM ((${lost}) INTERSECT ${of('public.anime_media')}) r) AS recovered`)
    ).rows[0]
  }
  const popular = await client.query(`
    SELECT a.mal_id AS "malId", a.title, a.members FROM anime a
    WHERE NOT EXISTS (SELECT 1 FROM public.anime_media m
      WHERE m.anime_id = a.mal_id AND m.media_type = 'background')
    ORDER BY a.members DESC NULLS LAST LIMIT 20`)
  return { types, popularWithoutBackground: popular.rows }
}
