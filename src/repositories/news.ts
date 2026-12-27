/**
 * Guardado de señales. Una transacción con lock propio: dos workers a la vez no
 * duplican una URL ni abren dos historias del mismo hecho. No escribe artículos.
 */
import { eq, sql } from 'drizzle-orm'
import { db } from '../libs/db.js'
import { capFacts } from '../libs/news/facts.js'
import { newsFeed } from '../libs/news/feeds.js'
import type { CatalogIndex } from '../libs/news/titles.js'
import { newsSignal } from '../schemas/newsSignal.js'
import type {
  NewsEvent,
  NewsFacts,
  NewsFeedResult,
  NewsItem,
} from '../types/news.js'
import { sanitizeError } from '../utils/sanitizeError.js'
import { catalogIndex } from './news/catalog.js'
import { linksFor } from './news/links.js'
import { describeStory, storyFor, worksOf } from './news/stories.js'
import type { Tx } from './news/tx.js'
import { invalidItem } from './news/validate.js'
import { taskRepository } from './tasks.js'

/** Una URL conocida se actualiza: no se reagrupa ni se duplica. */
const update = async (tx: Tx, item: NewsItem): Promise<boolean> => {
  const [old] = await tx
    .select({ id: newsSignal.id, facts: newsSignal.facts })
    .from(newsSignal)
    .where(eq(newsSignal.url, item.url))
  if (!old) return false
  const before = old.facts as NewsFacts
  const { malIds, candidates } = before
  // Las etiquetas de una lectura no se mezclan con las de otra: vale entera la
  // de la página, y sin releerla, la que ya había.
  const isKept = !item.enriched && before.labelled === true
  const facts = isKept
    ? before
    : {
        ...item.facts,
        ...(malIds && { malIds }),
        ...(candidates && { candidates }),
      }
  await tx
    .update(newsSignal)
    .set({
      title: item.title,
      publishedAt: sql`coalesce(${item.publishedAt?.toISOString() ?? null}::timestamptz, published_at)`,
      facts: capFacts(facts),
    })
    .where(eq(newsSignal.id, old.id))
  return true
}

const insert = async (
  tx: Tx,
  feed: string,
  item: NewsItem,
  index: CatalogIndex
) => {
  const { links, candidates, malIds } = await linksFor(tx, item, index)
  const facts: NewsFacts = { ...item.facts }
  if (malIds.length) facts.malIds = malIds
  if (candidates.length) facts.candidates = candidates
  const { events, eventSeason, eventWork } = item.facts
  const storyId = await storyFor(
    tx,
    {
      sourceId: feed,
      type: item.type,
      title: item.title,
      entities: links.map((l) => `${l.type}:${l.id}`),
      events: events as NewsEvent[] | undefined,
      season: eventSeason as string | undefined,
      works: worksOf(
        eventWork as string | undefined,
        index,
        item.facts.eventAliases as string[] | undefined
      ),
    },
    item.publishedAt ?? new Date(),
    index
  )
  await describeStory(tx, storyId, item.type, links)
  await tx.insert(newsSignal).values({
    sourceId: feed,
    sourceName: newsFeed(feed)?.name ?? feed,
    url: item.url,
    title: item.title,
    publishedAt: item.publishedAt,
    facts: capFacts(facts),
    storyId,
  })
}

// `|| 0`: sin fecha o con una inválida (NaN) no descuadra el orden del resto.
const oldestFirst = (a: NewsItem, b: NewsItem) =>
  (a.publishedAt?.getTime() || 0) - (b.publishedAt?.getTime() || 0)

export const newsRepository = {
  async saveNewsFeed(results: NewsFeedResult[]): Promise<number> {
    const index = results.some((r) => r.items.length)
      ? await catalogIndex()
      : new Map()
    let saved = 0
    const skipped: string[] = []
    for (const result of results) {
      await db.transaction(async (tx) => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtext('anime-scraper:news'))`
        )
        for (const item of [...result.items].sort(oldestFirst)) {
          let reason = invalidItem(item)
          if (!reason)
            // Savepoint propio: un item que falle no arrastra al resto.
            await tx
              .transaction(async (point) => {
                if (!(await update(point, item)))
                  await insert(point, result.feed, item, index)
              })
              .then(() => saved++)
              .catch((error) => {
                reason = sanitizeError((error as Error)?.message).slice(0, 120)
              })
          if (reason) skipped.push(`${item.url.slice(0, 120)}: ${reason}`)
        }
      })
      // Los validadores se guardan solo si los items quedaron escritos.
      await taskRepository.mergeTaskPayload(result.taskId, { ...result.state })
    }
    if (skipped.length > 0)
      console.warn(
        `news: ${skipped.length} item(s) saltados · ${skipped.slice(0, 3).join(' · ')}`
      )
    return saved
  },
}
