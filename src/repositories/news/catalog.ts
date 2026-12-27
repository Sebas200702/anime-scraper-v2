/** Títulos del catálogo para enlazar, cacheados unos minutos por proceso. */
import { sql } from 'drizzle-orm'
import { db } from '../../libs/db.js'
import {
  type CatalogIndex,
  type CatalogRow,
  buildIndex,
} from '../../libs/news/titles.js'

const TTL_MS = 10 * 60_000

const catalog = (type: 'anime' | 'manga') =>
  sql.raw(`
    SELECT '${type}' AS type, e.mal_id AS id, e.title, e.title_english AS english,
      coalesce(e.members, 0) AS members, e.is_adult AS "isAdult",
      (SELECT array_agg(s.title) FROM ${type}_title_synonym s
        WHERE s.${type}_id = e.mal_id) AS synonyms
    FROM ${type} e`)

export const loadCatalogRows = async (): Promise<CatalogRow[]> => {
  const rows: CatalogRow[] = []
  for (const type of ['anime', 'manga'] as const) {
    const result = await db.execute(catalog(type))
    for (const r of result.rows as Record<string, any>[])
      rows.push({
        type,
        id: Number(r.id),
        titles: [r.title, r.english].filter(Boolean),
        synonyms: r.synonyms ?? [],
        members: Number(r.members),
        isAdult: Boolean(r.isAdult),
      })
  }
  return rows
}

let cached: { at: number; index: CatalogIndex } | undefined

export const catalogIndex = async (): Promise<CatalogIndex> => {
  if (!cached || Date.now() - cached.at > TTL_MS)
    cached = { at: Date.now(), index: buildIndex(await loadCatalogRows()) }
  return cached.index
}
