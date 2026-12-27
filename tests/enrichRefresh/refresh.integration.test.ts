import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { db, pool } from '../../src/libs/db.js'
import { withRefreshLock } from '../../src/libs/enrich-refresh/lock.js'
import { runRefresh } from '../../src/libs/enrich-refresh/runner.js'
import {
  REFRESH_SOURCE,
  createState,
} from '../../src/libs/enrich-refresh/state.js'
import { aboutStep } from '../../src/libs/enrich-refresh/steps/about.js'
import { musicStep } from '../../src/libs/enrich-refresh/steps/music.js'
import type { Step } from '../../src/libs/enrich-refresh/types.js'

/** RUN_DB_TESTS=1: characters and songs 9905xx, scratch databases only. */
const RUN = Boolean(process.env.RUN_DB_TESTS)
const [EMPTY, FILLED, SONG] = [990501, 990502, 990503]
const DAY = 86_400_000

const fake: Step = {
  name: 'test-step',
  intervalDays: 10,
  batch: 2,
  candidates: async () => [1, 2, 3, 4],
  run: async () => ({ filled: 0 }),
}

const cleanup = async () => {
  await db.execute(
    sql`DELETE FROM ingest.task WHERE source = ${REFRESH_SOURCE}`
  )
  await db.execute(sql`DELETE FROM ingest.task_policy
    WHERE source = ${REFRESH_SOURCE}`)
  await db.execute(sql`DELETE FROM character
    WHERE mal_id IN (${EMPTY}, ${FILLED})`)
  await db.execute(sql`DELETE FROM music WHERE id = ${SONG}`)
}

describe.skipIf(!RUN)('enrich refresh (Postgres)', () => {
  beforeAll(cleanup)
  afterAll(cleanup)

  test('never tried first, then the oldest; the interval holds', async () => {
    let now = Date.parse('2026-01-01T00:00:00Z')
    const state = createState(db, () => now)
    await state.mark(fake, [3])
    now += DAY
    await state.mark(fake, [2])
    expect(await state.due(fake, [1, 2, 3, 4])).toEqual([1, 4])
    now += 10 * DAY
    expect(await state.due(fake, [1, 2, 3, 4])).toEqual([1, 4, 3, 2])
    await db.execute(sql`INSERT INTO ingest.task_policy
      (source, task_type, refresh_interval_seconds)
      VALUES (${REFRESH_SOURCE}, 'test-step', 31536000)`)
    expect(await state.due(fake, [1, 2, 3, 4])).toEqual([1, 4])
  })

  test('marking again keeps what the step counts on the row', async () => {
    await db.execute(sql`UPDATE ingest.task SET attempts = 1,
      payload = '{"failedOn":"2026-01-01"}'
      WHERE source = ${REFRESH_SOURCE} AND entity_id = '2'`)
    await createState(db).mark(fake, [2])
    const { rows } = await db.execute(sql`SELECT status, attempts, payload,
      refresh_after FROM ingest.task
      WHERE source = ${REFRESH_SOURCE} AND entity_id = '2'`)
    expect(rows[0]).toEqual({
      status: 'completed',
      attempts: 1,
      payload: { failedOn: '2026-01-01' },
      refresh_after: null,
    })
  })

  test('one run at a time, and the lock is freed after it', async () => {
    const inner = await withRefreshLock(pool, () =>
      withRefreshLock(pool, async () => 'second')
    )
    expect(inner).toEqual({ value: null })
    expect(await withRefreshLock(pool, async () => 1)).toEqual({ value: 1 })
  })

  test('runs of different steps go together; a shared one does not', async () => {
    const take = (steps: string[]) =>
      withRefreshLock(pool, async () => 'ran', steps)
    await withRefreshLock(
      pool,
      async () => {
        expect(await take(['c'])).toEqual({ value: 'ran' })
        expect(await take(['c', 'b'])).toBeNull()
        expect(await take(['c'])).toEqual({ value: 'ran' })
      },
      ['a', 'b']
    )
  })

  test('the biography step fills empty columns only, once', async () => {
    const about = 'Age: 17\nHeight: 160 cm'
    await db.execute(sql`INSERT INTO character (mal_id, name, about, age)
      VALUES (${EMPTY}, 'Empty', ${about}, NULL),
        (${FILLED}, 'Filled', ${about}, '40')`)
    const deps = { state: createState(db) }
    const [first] = await runRefresh([aboutStep(db)], deps)
    const { rows } = await db.execute(sql`SELECT age, height FROM character
      WHERE mal_id IN (${EMPTY}, ${FILLED}) ORDER BY mal_id`)
    expect(rows).toEqual([
      { age: '17', height: 160 },
      { age: '40', height: 160 },
    ])
    expect(first).toMatchObject({ failed: 0, left: 0 })
    const [second] = await runRefresh([aboutStep(db)], deps)
    expect(second).toMatchObject({ tried: 0, filled: 0 })
  })

  test('a song Apple does not return is not asked again', async () => {
    await db.execute(sql`INSERT INTO music (id, title, type)
      VALUES (${SONG}, 'S', 'OP')`)
    await db.execute(sql`INSERT INTO music_stream
      (music_id, provider, external_id, url)
      VALUES (${SONG}, 'apple', '123', 'https://music.apple.com/jp/x')`)
    let asked = 0
    const step = () =>
      musicStep(async () => {
        asked++
        return { results: [] }
      })
    const deps = { state: createState(db) }
    await runRefresh([step()], deps)
    const requests = asked
    expect(requests).toBeGreaterThan(0)
    const [second] = await runRefresh([step()], deps)
    expect(second).toMatchObject({ tried: 0 })
    expect(asked).toBe(requests)
  })
})
