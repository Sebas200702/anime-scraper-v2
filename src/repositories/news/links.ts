/** Enlaces de un item: ids de la fuente primero, si no la regla de título. */
import { sql } from 'drizzle-orm'
import { eventsOf } from '../../libs/news/event.js'
import { type Link, matchTitle } from '../../libs/news/match.js'
import { namesEntry } from '../../libs/news/season.js'
import type { CatalogIndex } from '../../libs/news/titles.js'
import type { MalRef, NewsItem } from '../../types/news.js'
import type { Tx } from './tx.js'

/** The catalog entry; `null` = not there. */
const entryOf = async (tx: Tx, ref: MalRef) => {
  const table = sql.raw(ref.type === 'manga' ? 'manga' : 'anime')
  const found = await tx.execute(
    sql`SELECT is_adult, title, title_english FROM ${table}
      WHERE mal_id = ${ref.id}`
  )
  const row = found.rows[0] as
    | { is_adult: boolean; title: string; title_english: string | null }
    | undefined
  return row
    ? {
        isAdult: row.is_adult,
        titles: [row.title, row.title_english].filter(Boolean) as string[],
      }
    : null
}

const ANIME_EVENTS = ['new-anime', 'new-season', 'film']

const isAnimeNews = (title: string) =>
  eventsOf(title).events.some((e) => ANIME_EVENTS.includes(e))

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
  const isNamed = namesEntry(item.title)
  let otherSeason = false
  for (const ref of item.refs) {
    const entry = await entryOf(tx, ref)
    if (entry?.isAdult) continue
    malIds.push(`${ref.type}:${ref.id}`)
    if (!entry) candidates.push(`${ref.type}:${ref.id}`)
    else if (ref.type === 'anime' && !isNamed(entry.titles)) {
      candidates.push(`${ref.type}:${ref.id}`)
      otherSeason = true
    } else found.push(ref)
  }
  const named = found.find((ref) =>
    byTitle.links.some((l) => l.type === ref.type && l.id === ref.id)
  )
  const anime = found.find((r) => r.type === 'anime')
  // When the headline is about another season, the manga does not take its place.
  // The main entry has the medium of the event; the source work comes second.
  const main =
    otherSeason || isAnimeNews(item.title)
      ? anime
      : (named ?? anime ?? found[0])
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
