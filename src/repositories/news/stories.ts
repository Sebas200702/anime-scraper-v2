/** Agrupación: a qué historia va una señal y qué puede cambiar en ella. */
import { and, eq, sql } from 'drizzle-orm'
import {
  GROUP_WINDOW_DAYS,
  type Signal,
  sameStory,
} from '../../libs/news/group.js'
import type { Link } from '../../libs/news/match.js'
import { type CatalogIndex, norm } from '../../libs/news/titles.js'
import { newsStory, newsStoryEntity } from '../../schemas/newsStory.js'
import type { NewsStoryType } from '../../types/news.js'
import type { Tx } from './tx.js'

type StoredSignal = Signal & {
  storyId: number
  work?: string | null
  aliases?: string[] | null
}

/** The name and the entries carrying it: "Blue Box" is "Ao no Hako". */
export const worksOf = (
  work: string | null | undefined,
  index: CatalogIndex,
  aliases: string[] = []
): string[] =>
  (work ? [work, ...aliases] : []).flatMap((name) => [
    norm(name),
    ...(index.get(norm(name)) ?? []).map(({ row }) => `${row.type}:${row.id}`),
  ])

const recentStories = async (tx: Tx, at: Date) => {
  const days = sql.raw(`interval '${GROUP_WINDOW_DAYS} days'`)
  const result = await tx.execute(sql`
    SELECT g.story_id AS "storyId", g.source_id AS "sourceId", g.title, s.type,
      g.facts->'events' AS events, g.facts->>'eventWork' AS work,
      g.facts->>'eventSeason' AS season, g.facts->'eventAliases' AS aliases,
      coalesce((SELECT array_agg(l.entity_type || ':' || l.entity_id)
        FROM news_story_entity l WHERE l.story_id = s.id), '{}') AS entities
    FROM news_signal g JOIN news_story s ON s.id = g.story_id
    WHERE coalesce(g.published_at, g.created_at)
      BETWEEN ${at.toISOString()}::timestamptz - ${days}
      AND ${at.toISOString()}::timestamptz + ${days}
    ORDER BY g.story_id, g.id`)
  const stories = new Map<number, Signal[]>()
  for (const row of result.rows as unknown as StoredSignal[]) {
    const list = stories.get(row.storyId) ?? []
    list.push(row)
    stories.set(row.storyId, list)
  }
  return stories
}

/**
 * Bloquea la historia y sus artículos hasta el commit: ni una aprobación ni un
 * artículo nuevo se cuelan. `false` = ya publicada, aprobada o descartada.
 */
const lockOpen = async (tx: Tx, storyId: number): Promise<boolean> => {
  await tx.execute(
    sql`SELECT 1 FROM news_story WHERE id = ${storyId} FOR UPDATE`
  )
  const articles = await tx.execute(sql`SELECT status, approved_at
    FROM news_article WHERE story_id = ${storyId} FOR UPDATE`)
  return (articles.rows as { status: string; approved_at: unknown }[]).every(
    (a) => a.status === 'draft' && a.approved_at === null
  )
}

/** La mejor historia abierta del mismo hecho, o una nueva. */
export const storyFor = async (
  tx: Tx,
  signal: Signal,
  at: Date,
  index: CatalogIndex
): Promise<number> => {
  const matches: { id: number; score: number }[] = []
  for (const [id, signals] of await recentStories(tx, at)) {
    if (signals.some((s) => s.sourceId === signal.sourceId)) continue
    const score = Math.max(
      ...signals.map((s) =>
        sameStory(signal, {
          ...s,
          works: worksOf(
            (s as StoredSignal).work,
            index,
            (s as StoredSignal).aliases ?? []
          ),
        })
      )
    )
    if (score > 0) matches.push({ id, score })
  }
  for (const { id } of matches.sort((a, b) => b.score - a.score))
    if (await lockOpen(tx, id)) return id
  const [story] = await tx
    .insert(newsStory)
    .values({ type: signal.type })
    .returning({ id: newsStory.id })
  return story!.id
}

/** Tipo y enlaces de una historia abierta (la devolvió `storyFor`). */
export const describeStory = async (
  tx: Tx,
  storyId: number,
  type: NewsStoryType,
  links: Link[]
) => {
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
