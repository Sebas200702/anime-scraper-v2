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
import type { NewsFacts, NewsFeedResult, NewsItem } from '../types/news.js'
import { catalogIndex } from './news/catalog.js'
import { linksFor } from './news/links.js'
import { describeStory, storyFor } from './news/stories.js'
import type { Tx } from './news/tx.js'
import { taskRepository } from './tasks.js'

/** Una URL conocida se actualiza: no se reagrupa ni se duplica. */
const update = async (tx: Tx, item: NewsItem): Promise<boolean> => {
  const [old] = await tx
    .select({ id: newsSignal.id, facts: newsSignal.facts })
    .from(newsSignal)
    .where(eq(newsSignal.url, item.url))
  if (!old) return false
  const before = old.facts as NewsFacts
  // Sin releer la página, lo que ella dio antes pesa más que el feed.
  const facts = item.enriched
    ? { ...before, ...item.facts }
    : { ...item.facts, ...before }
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
  const storyId = await storyFor(
    tx,
    {
      sourceId: feed,
      type: item.type,
      title: item.title,
      entities: links.map((l) => `${l.type}:${l.id}`),
    },
    item.publishedAt ?? new Date()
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

const oldestFirst = (a: NewsItem, b: NewsItem) =>
  (a.publishedAt?.getTime() ?? 0) - (b.publishedAt?.getTime() ?? 0)

export const newsRepository = {
  async saveNewsFeed(results: NewsFeedResult[]): Promise<number> {
    const index = results.some((r) => r.items.length)
      ? await catalogIndex()
      : new Map()
    let saved = 0
    for (const result of results) {
      await db.transaction(async (tx) => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtext('anime-scraper:news'))`
        )
        for (const item of [...result.items].sort(oldestFirst)) {
          if (!(await update(tx, item)))
            await insert(tx, result.feed, item, index)
          saved++
        }
      })
      // Los validadores se guardan solo si los items quedaron escritos.
      await taskRepository.mergeTaskPayload(result.taskId, { ...result.state })
    }
    return saved
  },
}
