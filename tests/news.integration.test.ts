import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { db } from '../src/libs/db.js'
import { newsRepository } from '../src/repositories/news.js'
import { initializeNewsTasks } from '../src/scripts/initializeNewsTasks.js'
import type { NewsFeedResult, NewsItem } from '../src/types/news.js'

/** Contra Postgres con las tablas `news_*` (RUN_DB_TESTS=1). */
const RUN = Boolean(process.env.RUN_DB_TESTS)
const [SHOW, ADULT] = [996201, 996202]
const host = 'https://news.test'

const clean = async () => {
  await db.execute(sql`DELETE FROM news_article WHERE slug LIKE 'news-test%'`)
  await db.execute(sql`DELETE FROM news_story WHERE id IN
    (SELECT story_id FROM news_signal WHERE url LIKE ${`${host}%`})`)
  await db.execute(sql`DELETE FROM news_signal WHERE url LIKE ${`${host}%`}`)
  await db.execute(sql`DELETE FROM anime WHERE mal_id IN (${SHOW}, ${ADULT})`)
}

const item = (path: string, extra: Partial<NewsItem> = {}): NewsItem => ({
  url: `${host}/${path}`,
  title: 'Zzyzx Lighthouse Chronicle Anime Reveals Trailer',
  publishedAt: new Date('2026-12-26T10:00:00Z'),
  type: 'trailer',
  facts: { language: 'en' },
  refs: [],
  enriched: false,
  ...extra,
})

const save = (feed: string, ...items: NewsItem[]) =>
  newsRepository.saveNewsFeed([
    { taskId: -1, feed, items, state: {} } as NewsFeedResult,
  ])

const signals = async () =>
  (
    await db.execute(sql`SELECT g.url, g.title, g.facts, g.story_id, s.type
      FROM news_signal g JOIN news_story s ON s.id = g.story_id
      WHERE g.url LIKE ${`${host}%`} ORDER BY g.url`)
  ).rows as any[]

const entities = async (story: number) =>
  (
    await db.execute(sql`SELECT entity_type, entity_id, is_main
      FROM news_story_entity WHERE story_id = ${story}`)
  ).rows

describe.skipIf(!RUN)('news (Postgres)', () => {
  beforeAll(async () => {
    await clean()
    await db.execute(sql`INSERT INTO anime (mal_id, title, members, rating)
      VALUES (${SHOW}, 'Zzyzx Lighthouse Chronicle', 5000, null)`)
    await db.execute(sql`INSERT INTO anime (mal_id, title, members, rating)
      VALUES (${ADULT}, 'Qwerty Night Parlor', 5000, 'Rx - Hentai')`)
  })
  afterAll(clean)

  test('dos workers a la vez: una historia, sin duplicar URL', async () => {
    await Promise.all([
      save('ann', item('a')),
      save('mal', item('b')),
      save('ann', item('a')),
    ])
    const rows = await signals()
    expect(rows.map((r) => r.url)).toEqual([`${host}/a`, `${host}/b`])
    expect(rows[0].story_id).toBe(rows[1].story_id)
    expect(await entities(rows[0].story_id)).toEqual([
      { entity_type: 'anime', entity_id: SHOW, is_main: true },
    ])
  })

  test('repetir actualiza sin perder lo que dio la página', async () => {
    await save('mal', item('b', { enriched: true, facts: { cast: ['a: B'] } }))
    await save('mal', item('b', { title: 'Nuevo', facts: { cast: [] } }))
    const [, b] = await signals()
    expect(b).toMatchObject({ title: 'Nuevo', facts: { cast: ['a: B'] } })
    expect(await signals()).toHaveLength(2)
  })

  test('ids de la fuente: adultos fuera, desconocidos como candidatos', async () => {
    await save(
      'mal',
      item('c', {
        title: 'Qwerty Night Parlor Anime Announced',
        refs: [
          { type: 'anime', id: ADULT },
          { type: 'anime', id: 999999999 },
        ],
      })
    )
    const row = (await signals()).find((r) => r.url === `${host}/c`)!
    expect(await entities(row.story_id)).toEqual([])
    expect(row.facts).toMatchObject({
      malIds: ['anime:999999999'],
      candidates: ['anime:999999999'],
    })
  })

  test('un artículo publicado no cambia ni su historia', async () => {
    const [a] = await signals()
    await db.execute(sql`INSERT INTO news_article (story_id, status, slug,
      title, standfirst, body, composed_by, published_at, approved_at)
      VALUES (${a.story_id}, 'published', 'news-test', 't', 's', '[]',
      'person', now(), now())`)
    const before = await db.execute(sql`SELECT * FROM news_article`)
    await db.execute(sql`DELETE FROM news_story_entity
      WHERE story_id = ${a.story_id}`)
    await save('animeCorner', item('d', { title: a.title }))
    await save('anmoSugoi', item('a'))
    expect(await entities(a.story_id)).toEqual([])
    const after = await db.execute(sql`SELECT * FROM news_article`)
    expect(after.rows).toEqual(before.rows)
  })

  test('una tarea por feed encendido, idempotente', async () => {
    const count = async () =>
      Number(
        (
          await db.execute(
            sql`SELECT count(*) FROM ingest.task WHERE source = 'news'`
          )
        ).rows[0]!.count
      )
    await initializeNewsTasks()
    await initializeNewsTasks()
    expect(await count()).toBe(5)
    await db.execute(sql`DELETE FROM ingest.task WHERE source = 'news'`)
  })
})
