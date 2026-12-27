/** Agrupación: a qué historia va una señal y qué puede cambiar en ella. */
import { and, eq, sql } from 'drizzle-orm'
import {
  GROUP_WINDOW_DAYS,
  type Signal,
  sameStory,
} from '../../libs/news/group.js'
import type { Link } from '../../libs/news/match.js'
import { newsStory, newsStoryEntity } from '../../schemas/newsStory.js'
import type { NewsStoryType } from '../../types/news.js'
import type { Tx } from './tx.js'

const recentStories = async (tx: Tx, at: Date) => {
  const days = sql.raw(`interval '${GROUP_WINDOW_DAYS} days'`)
  const result = await tx.execute(sql`
    SELECT g.story_id AS "storyId", g.source_id AS "sourceId", g.title, s.type,
      coalesce((SELECT array_agg(l.entity_type || ':' || l.entity_id)
        FROM news_story_entity l WHERE l.story_id = s.id), '{}') AS entities
    FROM news_signal g JOIN news_story s ON s.id = g.story_id
    WHERE coalesce(g.published_at, g.created_at)
      BETWEEN ${at.toISOString()}::timestamptz - ${days}
      AND ${at.toISOString()}::timestamptz + ${days}
    ORDER BY g.story_id, g.id`)
  const stories = new Map<number, Signal[]>()
  for (const row of result.rows as unknown as (Signal & {
    storyId: number
  })[]) {
    const list = stories.get(row.storyId) ?? []
    list.push(row)
    stories.set(row.storyId, list)
  }
  return stories
}

/** La mejor historia existente del mismo hecho, o una nueva. */
export const storyFor = async (
  tx: Tx,
  signal: Signal,
  at: Date
): Promise<number> => {
  let best: { id: number; score: number } | undefined
  for (const [id, signals] of await recentStories(tx, at)) {
    if (signals.some((s) => s.sourceId === signal.sourceId)) continue
    const score = Math.max(...signals.map((s) => sameStory(signal, s)))
    if (score > 0 && score > (best?.score ?? 0)) best = { id, score }
  }
  if (best) return best.id
  const [story] = await tx
    .insert(newsStory)
    .values({ type: signal.type })
    .returning({ id: newsStory.id })
  return story!.id
}

/** Tipo y enlaces; nada de esto cambia bajo un artículo publicado o aprobado. */
export const describeStory = async (
  tx: Tx,
  storyId: number,
  type: NewsStoryType,
  links: Link[]
) => {
  const locked = await tx.execute(sql`SELECT 1 FROM news_article
    WHERE story_id = ${storyId}
      AND (status = 'published' OR approved_at IS NOT NULL) LIMIT 1`)
  if (locked.rows.length > 0) return
  if (type !== 'other')
    await tx
      .update(newsStory)
      .set({ type })
      .where(and(eq(newsStory.id, storyId), eq(newsStory.type, 'other')))
  if (links.length === 0) return
  const main = await tx.execute(sql`SELECT 1 FROM news_story_entity
    WHERE story_id = ${storyId} AND is_main LIMIT 1`)
  await tx
    .insert(newsStoryEntity)
    .values(
      links.map((l) => ({
        storyId,
        entityType: l.type,
        entityId: l.id,
        confidence: l.confidence,
        isMain: l.isMain && main.rows.length === 0,
      }))
    )
    .onConflictDoNothing()
}
