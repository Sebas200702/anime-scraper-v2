/** Stored signals take what a better reader finds (RUN_DB_TESTS=1). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { db } from '../../src/libs/db.js'
import { newsRepository } from '../../src/repositories/news.js'
import type { NewsFacts, NewsFeedResult } from '../../src/types/news.js'

const host = 'https://news-reader.test'

const save = (feed: string, path: string, facts: NewsFacts, enriched = false) =>
  newsRepository.saveNewsFeed([
    {
      taskId: -1,
      feed,
      state: {},
      items: [
        {
          url: `${host}/${path}`,
          title: 'Zzyzx Harbour Manga Ends',
          publishedAt: new Date('2026-12-26T10:00:00Z'),
          type: 'announcement',
          refs: [],
          facts: { labelled: true, ...facts },
          enriched,
        },
      ],
    } as NewsFeedResult,
  ])

const clean = async () => {
  await db.execute(sql`DELETE FROM news_story WHERE id IN
    (SELECT story_id FROM news_signal WHERE url LIKE ${`${host}%`})`)
  await db.execute(sql`DELETE FROM news_signal WHERE url LIKE ${`${host}%`}`)
}

const rows = async (path: string) =>
  (
    await db.execute(sql`SELECT facts, story_id FROM news_signal
      WHERE url = ${`${host}/${path}`}`)
  ).rows as { facts: NewsFacts; story_id: number }[]

describe.skipIf(!process.env.RUN_DB_TESTS)('stored signals (Postgres)', () => {
  beforeAll(clean, 60_000)
  afterAll(clean)

  test('an outlet without pages takes its feed again, in the same story', async () => {
    await save('mal', 'a', { eventPart: 'volume 8' })
    await db.execute(sql`UPDATE news_signal
      SET facts = facts || '{"candidates":["manga:1"]}'
      WHERE url = ${`${host}/a`}`)
    const [before] = await rows('a')
    await save('mal', 'a', { about: ['lastVolume|8'], reader: 2 })
    const after = await rows('a')
    expect(after).toHaveLength(1)
    expect(after[0]!.story_id).toBe(before!.story_id)
    expect(after[0]!.facts).toEqual({
      labelled: true,
      about: ['lastVolume|8'],
      reader: 2,
      candidates: ['manga:1'],
    })
  })

  test('a page is read again once by a newer reader', async () => {
    const urls = [`${host}/b`]
    await save('ann', 'b', { cast: ['A: B'] }, true)
    expect(await newsRepository.readUrls(urls, 2)).toEqual(new Set())
    // Its page did not answer: the reading of before stays, and is not retried.
    await save('ann', 'b', { reader: 2 })
    expect((await rows('b'))[0]!.facts.cast).toEqual(['A: B'])
    expect(await newsRepository.readUrls(urls, 2)).toEqual(new Set(urls))
  })
})
