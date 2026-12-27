/** Enlaces de un item: ids de la fuente primero, si no la regla de título. */
import { sql } from 'drizzle-orm'
import { type Link, matchTitle } from '../../libs/news/match.js'
import type { CatalogIndex } from '../../libs/news/titles.js'
import type { MalRef, NewsItem } from '../../types/news.js'
import type { Tx } from './tx.js'

/** `true` = adulto; ausente = no está en el catálogo. */
const adultFlag = async (tx: Tx, ref: MalRef): Promise<boolean | null> => {
  const table = sql.raw(ref.type === 'manga' ? 'manga' : 'anime')
  const found = await tx.execute(
    sql`SELECT is_adult FROM ${table} WHERE mal_id = ${ref.id}`
  )
  const row = found.rows[0] as { is_adult: boolean } | undefined
  return row ? row.is_adult : null
}

export const linksFor = async (
  tx: Tx,
  item: NewsItem,
  index: CatalogIndex
): Promise<{ links: Link[]; candidates: string[]; malIds: string[] }> => {
  const byTitle = matchTitle(item.title, index)
  if (item.refs.length === 0) return { ...byTitle, malIds: [] }

  const found: MalRef[] = []
  const candidates: string[] = []
  const malIds: string[] = []
  for (const ref of item.refs) {
    const adult = await adultFlag(tx, ref)
    if (adult === true) continue
    malIds.push(`${ref.type}:${ref.id}`)
    if (adult === null) candidates.push(`${ref.type}:${ref.id}`)
    else found.push(ref)
  }
  const named = found.find((ref) =>
    byTitle.links.some((l) => l.type === ref.type && l.id === ref.id)
  )
  const main = named ?? found.find((r) => r.type === 'anime') ?? found[0]
  return {
    links: found.map((ref) => ({
      ...ref,
      confidence: 1,
      isMain: ref === main,
    })),
    candidates,
    malIds,
  }
}
