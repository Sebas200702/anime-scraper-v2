/** Agrupación: a qué historia va una señal y qué puede cambiar en ella. */
import { and, eq, sql } from 'drizzle-orm'
import {
  GROUP_WINDOW_DAYS,
  type Signal,
  sameStory,
} from '../../libs/news/group.js'
import type { Link } from '../../libs/news/match.js'
import { type CatalogIndex, norm } from '../../libs/news/titles.js'
import { isTold } from '../../libs/news/told.js'
import { newsStory, newsStoryEntity } from '../../schemas/newsStory.js'
import type { NewsStoryType } from '../../types/news.js'
import type { Tx } from './tx.js'

type StoredSignal = Signal & {
  storyId: number
  work?: string | null
  aliases?: string[] | null
  at: string
}

/** A story to write in, or the closed one that already told the news. */
export type Placed = { storyId: number } | { toldIn: number }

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
      coalesce(g.published_at, g.created_at) AS at,
      coalesce((SELECT array_agg(l.entity_type || ':' || l.entity_id)
        FROM news_story_entity l WHERE l.story_id = s.id), '{}') AS entities
    FROM news_signal g JOIN news_story s ON s.id = g.story_id
    WHERE coalesce(g.published_at, g.created_at)
      BETWEEN ${at.toISOString()}::timestamptz - ${days}
      AND ${at.toISOString()}::timestamptz + ${days}
    ORDER BY g.story_id, g.id`)
  const stories = new Map<number, StoredSignal[]>()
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

/** How well a stored story matches, and whether it surely is this news. */
const matchOf = (
  signal: Signal,
  at: Date,
  index: CatalogIndex,
  stored: StoredSignal[]
) => {
  let [score, isSure] = [0, false]
  for (const s of stored) {
    const other = { ...s, works: worksOf(s.work, index, s.aliases ?? []) }
    score = Math.max(score, sameStory(signal, other))
    isSure ||= isTold(signal, other, at.getTime() - Date.parse(s.at))
  }
  return { score, isSure }
}

/** The best open match, else the closed one that told it, else a new story. */
export const storyFor = async (
  tx: Tx,
  signal: Signal,
  at: Date,
  index: CatalogIndex
): Promise<Placed> => {
  const matches: { id: number; score: number; isSure: boolean }[] = []
  for (const [id, stored] of await recentStories(tx, at)) {
    if (stored.some((s) => s.sourceId === signal.sourceId)) continue
    const match = matchOf(signal, at, index, stored)
    if (match.score > 0) matches.push({ id, ...match })
  }
  let toldIn: number | undefined
  for (const { id, isSure } of matches.sort((a, b) => b.score - a.score)) {
    if (await lockOpen(tx, id)) return { storyId: id }
    if (isSure) toldIn ??= id
  }
  if (toldIn !== undefined) return { toldIn }
  const [story] = await tx
    .insert(newsStory)
    .values({ type: signal.type })
    .returning({ id: newsStory.id })
  return { storyId: story!.id }
}

export const logTold = (feed: string, url: string, story: number) =>
  console.log(`news: ${feed} ${url} already told in story ${story}`)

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
