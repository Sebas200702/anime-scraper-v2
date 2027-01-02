import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { db, pool } from '../src/libs/db.js'
import { newsRepository } from '../src/repositories/news.js'
import { catalogIndex } from '../src/repositories/news/catalog.js'
import { initializeNewsTasks } from '../src/scripts/initializeNewsTasks.js'
import { fetchNewsFeed } from '../src/services/news.js'
import type { ScrapingTask } from '../src/types/index.js'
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

/** These specs write and delete: never on a database that holds real news. */
const refuseRealData = async () => {
  const real = await db.execute(sql`SELECT 1 FROM news_signal
    WHERE url NOT LIKE ${`${host}%`} LIMIT 1`)
  if (real.rows.length)
    throw new Error('This database holds real news: use a scratch one')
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
  // The first link loads every catalog title: too slow for a test's 5 s.
  const WARM_MS = 60_000
  beforeAll(async () => {
    await refuseRealData()
    await clean()
    await db.execute(sql`INSERT INTO anime (mal_id, title, members, rating)
      VALUES (${SHOW}, 'Zzyzx Lighthouse Chronicle', 5000, null)`)
    // The app's triggers derive `is_adult`; this database has none.
    await db.execute(sql`INSERT INTO anime
      (mal_id, title, members, rating, is_adult)
      VALUES (${ADULT}, 'Qwerty Night Parlor', 5000, 'Rx - Hentai', true)`)
    await catalogIndex()
  }, WARM_MS)
  // Nothing to clean when the database was refused.
  afterAll(async () => {
    await refuseRealData()
    await clean()
  })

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
    const page = { labelled: true, cast: ['a: B'] }
    await save('mal', item('b', { enriched: true, facts: page }))
    // Sin página, el feed no mezcla sus etiquetas con las que ya había.
    const feed = { labelled: true, unknown: ['cast|a: B'] }
    await save('mal', item('b', { title: 'Nuevo', facts: feed }))
    const [, b] = await signals()
    expect(b).toMatchObject({ title: 'Nuevo' })
    expect(b!.facts).toEqual(page)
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

  const article = (story: number, status: string, slug: string) =>
    db.execute(sql`INSERT INTO news_article (story_id, status, slug, title,
      standfirst, body, composed_by, published_at, approved_at, approved_via)
      VALUES (${story}, ${status}, ${slug}, 't', 's', '[]', 'person',
      ${status === 'published' ? sql`now()` : sql`null`},
      ${status === 'published' ? sql`now()` : sql`null`},
      ${status === 'published' ? 'system' : null})`)

  const storyOf = async (path: string) =>
    (await signals()).find((r) => r.url === `${host}/${path}`)!

  const reset = async () => {
    await db.execute(sql`DELETE FROM news_article WHERE slug LIKE 'news-test%'`)
    await db.execute(sql`DELETE FROM news_story WHERE id IN
      (SELECT story_id FROM news_signal WHERE url LIKE ${`${host}%`})`)
    await db.execute(sql`DELETE FROM news_signal WHERE url LIKE ${`${host}%`}`)
  }

  const stored = async (path: string) =>
    (
      await db.execute(sql`SELECT title, story_id FROM news_signal
        WHERE url = ${`${host}/${path}`}`)
    ).rows[0] as { title: string; story_id: number | null }

  const stories = async () =>
    (await db.execute(sql`SELECT id, type FROM news_story ORDER BY id`)).rows

  const close = async (path: string, state: string) => {
    const { story_id } = await stored(path)
    await article(
      story_id!,
      state === 'approved' ? 'draft' : state,
      `news-test-${state}`
    )
    if (state === 'approved')
      await db.execute(sql`UPDATE news_article SET approved_at = now()
        WHERE story_id = ${story_id}`)
    return story_id!
  }

  test.each(['published', 'discarded', 'approved'])(
    'a news told by a %s story is stored with no story',
    async (state) => {
      await reset()
      await save('ann', item('p1'))
      const old = await close('p1', state)
      const snapshot = async () => ({
        articles: (await db.execute(sql`SELECT * FROM news_article`)).rows,
        stories: await stories(),
        links: await entities(old),
      })
      const before = await snapshot()
      const log = spyOn(console, 'log')
      try {
        await save('mal', item('p2'))
        expect((await stored('p2')).story_id).toBeNull()
        expect(await snapshot()).toEqual(before)
        expect(log.mock.calls).toEqual([
          [`news: mal ${host}/p2 already told in story ${old}`],
        ])
        // Read again: still stored once, with no story, and not logged.
        await save('mal', item('p2', { title: 'Another Title' }))
        expect(await stored('p2')).toEqual({
          title: 'Another Title',
          story_id: null,
        })
        expect(await stories()).toEqual(before.stories)
        expect(log.mock.calls).toHaveLength(1)
      } finally {
        log.mockRestore()
      }
    }
  )

  test('a second trailer a day later opens its own story', async () => {
    await reset()
    const facts = { events: ['trailer'], eventWork: 'Zzyzx' }
    await save('ann', item('t1', { facts }))
    const old = await close('t1', 'published')
    const publishedAt = new Date('2026-12-27T11:00:00Z')
    await save('mal', item('t2', { facts, publishedAt }))
    const { story_id } = await stored('t2')
    expect(story_id).not.toBeNull()
    expect(story_id).not.toBe(old)
  })

  test('an open match comes before a closed one that scores higher', async () => {
    await reset()
    await save('ann', item('o1'))
    await close('o1', 'published')
    const open = (
      await db.execute(
        sql`INSERT INTO news_story (type) VALUES ('trailer') RETURNING id`
      )
    ).rows[0]!.id
    await db.execute(sql`INSERT INTO news_signal
      (source_id, source_name, url, title, published_at, story_id)
      VALUES ('animeCorner', 'c', ${`${host}/o2`},
        'Zzyzx Lighthouse Chronicle Trailer Reveals Online Today',
        '2026-12-26T10:00:00Z', ${open})`)
    await save('mal', item('o3'))
    expect((await stored('o3')).story_id).toBe(open as number)
  })

  test('una aprobación en curso no se salta', async () => {
    await db.execute(sql`DELETE FROM news_article WHERE slug LIKE 'news-test%'`)
    await db.execute(sql`DELETE FROM news_signal WHERE url LIKE ${`${host}%`}`)
    await save('ann', item('r1'))
    const old = await storyOf('r1')
    await article(old.story_id, 'draft', 'news-test-race')
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query(
        'UPDATE news_article SET approved_at = now() WHERE story_id = $1',
        [old.story_id]
      )
      const saving = save('mal', item('r2'))
      await Bun.sleep(300)
      await client.query('COMMIT')
      await saving
    } finally {
      client.release()
    }
    expect(
      (
        await db.execute(sql`SELECT story_id FROM news_signal
          WHERE url = ${`${host}/r2`}`)
      ).rows
    ).toEqual([{ story_id: null }])
  })

  test('un item malo se salta sin perder el resto', async () => {
    await db.execute(sql`DELETE FROM news_signal WHERE url LIKE ${`${host}%`}`)
    const saved = await save(
      'ann',
      item('ok1'),
      item('long', { url: `${host}/${'x'.repeat(3000)}` }),
      item('ftp', { url: 'ftp://news.test/a' }),
      item('date', { publishedAt: new Date(Number.NaN) }),
      item('facts', { facts: { dated: ['premiere|2027-02-31|Foo'] } }),
      item('db', { title: 'nul \u0000 byte' }),
      item('ok2')
    )
    expect(saved).toBe(2)
    expect((await signals()).map((r) => r.url)).toEqual([
      `${host}/ok1`,
      `${host}/ok2`,
    ])
  })

  test('sin la tabla o con NEWS=off no siembra ni falla', async () => {
    const tasks = async () =>
      (await db.execute(sql`SELECT 1 FROM ingest.task WHERE source = 'news'`))
        .rows.length
    await db.execute(sql`ALTER TABLE news_signal RENAME TO news_signal_off`)
    const log = spyOn(console, 'log')
    try {
      await initializeNewsTasks()
      await initializeNewsTasks()
      expect(await tasks()).toBe(0)
      expect(
        await fetchNewsFeed({
          id: 1,
          payload: { feed: 'ann' },
        } as unknown as ScrapingTask)
      ).toBeNull()
      expect(log.mock.calls).toHaveLength(1)
    } finally {
      log.mockRestore()
      await db.execute(sql`ALTER TABLE news_signal_off RENAME TO news_signal`)
    }
    process.env.NEWS = 'off'
    await initializeNewsTasks()
    delete process.env.NEWS
    expect(await tasks()).toBe(0)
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
    expect(await count()).toBe(4)
    await db.execute(sql`DELETE FROM ingest.task WHERE source = 'news'`)
  })
})
