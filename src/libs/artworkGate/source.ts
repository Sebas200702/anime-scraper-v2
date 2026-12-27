/** The DB rows behind `buildContexts`. */
import { sql } from 'drizzle-orm'
import { chunk } from '../../utils/chunk.js'
import type { AnimeInfo } from '../images/foreignArtwork/types.js'
import type { ContextSource } from './contexts.js'

const inBatches = async <T>(
  ids: number[],
  query: (list: ReturnType<typeof sql>) => ReturnType<typeof sql>
): Promise<T[]> => {
  const { db } = await import('../db.js')
  const rows: T[] = []
  for (const batch of chunk(ids, 1000)) {
    const list = sql.join(
      batch.map((id) => sql`${id}`),
      sql`, `
    )
    rows.push(...((await db.execute(query(list))).rows as unknown as T[]))
  }
  return rows
}

export const dbContextSource: ContextSource = {
  relations: (ids) =>
    inBatches<{ a: number; b: number }>(
      ids,
      (list) => sql`
        SELECT anime_id AS a, related_anime_id AS b FROM anime_relation
        WHERE relation_type <> 'Character'
          AND (anime_id IN (${list}) OR related_anime_id IN (${list}))`
    ),
  async anime(ids) {
    // The curated reference only exists once `mapping:load-reference` ran.
    const { db } = await import('../db.js')
    const probe = await db.execute(
      sql`SELECT to_regclass('ingest.anime_mapping_reference') AS name`
    )
    const curated = !!(probe.rows[0] as { name?: string | null })?.name
    const ref = curated ? sql`r.tvdb_id` : sql`NULL::int`
    const join = curated
      ? sql`LEFT JOIN ingest.anime_mapping_reference r ON r.mal_id = a.mal_id`
      : sql``
    return inBatches<AnimeInfo>(
      ids,
      (list) => sql`
        SELECT a.mal_id AS "malId", a.title,
          a.title_english AS "titleEnglish",
          a.title_japanese AS "titleJapanese",
          ARRAY(SELECT s.title FROM anime_title_synonym s
            WHERE s.anime_id = a.mal_id) AS synonyms,
          a.type, coalesce(a.year, extract(year FROM a.aired_from)::int) AS year,
          coalesce(a.members, 0) AS members, ${ref} AS "refTvdbId"
        FROM anime a ${join}
        WHERE a.mal_id IN (${list})`
    )
  },
}
