import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { db } from '../../src/libs/db.js'
import { runRefresh } from '../../src/libs/enrich-refresh/runner.js'
import { createState } from '../../src/libs/enrich-refresh/state.js'
import { authorSteps } from '../../src/libs/enrich-refresh/steps/authors.js'
import type { Probe, Profile } from '../../src/libs/images/authors/profile.js'

const RUN = Boolean(process.env.RUN_DB_TESTS)
const [LOW, TOP, SHARED, HELD, OWN] = [990801, 990802, 990803, 990804, 990805]
const WORK = 990800
const DAY = 86_400_000
const pic = (name: string) =>
  `https://pbs.twimg.com/profile_images/1/${name}_400x400.jpg`

const rows = async (query: ReturnType<typeof sql>) =>
  (await db.execute(query)).rows

const pictures = (staffId: number) =>
  rows(sql`SELECT src, source, priority, media_type FROM staff_media
    WHERE staff_id = ${staffId} ORDER BY id`)

const cleanup = async () => {
  await db.execute(sql`DELETE FROM ingest.task WHERE source = 'enrichRefresh'`)
  await db.execute(sql`DELETE FROM artist WHERE id BETWEEN 990800 AND 990899`)
  await db.execute(sql`DELETE FROM anime WHERE mal_id = ${WORK}`)
  await db.execute(
    sql`DELETE FROM staff WHERE mal_id BETWEEN 990800 AND 990899`
  )
}

const link = (id: number, handle: string) =>
  db.execute(sql`INSERT INTO staff_external_link (staff_id, site, url)
    VALUES (${id}, 'X', ${`https://x.com/${handle}`})`)

describe.skipIf(!RUN)('author pictures (Postgres)', () => {
  let clock = Date.parse('2030-01-01T10:00:00Z')
  /** One answer, or one per request (the last one stays). */
  let answers: Record<string, Profile | Profile[]>
  let times: Record<string, number[]>
  let probes: Record<string, Probe>
  let asked: string[]
  let retry: number
  let retried: boolean[]
  /** Holds every other answer until `top` was refused. */
  let gate: { wait: Promise<void>; open: () => void } | undefined
  let askedAtRefusal: number

  const run = (
    only: 'fill' | 'check',
    dailyCap?: number,
    deadline?: number,
    parallel?: number
  ) => {
    const steps = authorSteps(
      db,
      {
        resolve: async (handle, allow) => {
          asked.push(handle)
          if (retry) retried.push((await allow?.(retry)) ?? false)
          if (gate && handle !== 'top') await gate.wait
          if (gate && handle === 'top') {
            askedAtRefusal = asked.length
            // After every step that follows the answer: the refusal is known.
            setImmediate(gate.open)
          }
          ;(times[handle] ??= []).push(clock)
          const next = answers[handle]
          if (!Array.isArray(next)) return next ?? { kind: 'miss' }
          return next.length > 1 ? next.shift()! : next[0]!
        },
        probe: async (url) => probes[url] ?? 'ok',
      },
      {
        now: () => clock,
        wait: async (ms) => void (clock += ms),
        dailyCap,
        parallel,
      }
    )
    const name = only === 'fill' ? 'images:authors' : 'images:authors:check'
    return runRefresh(
      steps.filter((s) => s.name === name),
      { state: createState(db, () => clock), now: () => clock, deadline }
    )
  }

  beforeEach(async () => {
    await cleanup()
    clock += 100 * DAY
    asked = []
    times = {}
    retry = 0
    gate = undefined
    retried = []
    probes = {}
    answers = {
      low: { kind: 'picture', url: pic('low') },
      top: { kind: 'picture', url: pic('top') },
      both: { kind: 'picture', url: pic('both') },
      own: { kind: 'picture', url: pic('own') },
      held: { kind: 'picture', url: pic('held') },
    }
    for (const id of [LOW, TOP, SHARED, HELD, OWN])
      await db.execute(
        sql`INSERT INTO staff (mal_id, name) VALUES (${id}, ${`P ${id}`})`
      )
    await db.execute(
      sql`INSERT INTO anime (mal_id, title) VALUES (${WORK}, 'Work')`
    )
    await db.execute(sql`INSERT INTO anime_staff (anime_id, staff_id, role)
      VALUES (${WORK}, ${TOP}, 'Art')`)
    await link(LOW, 'low')
    await link(TOP, 'top')
    await link(SHARED, 'both')
    await link(HELD, 'held')
    await link(OWN, 'own')
    // Another person's artist row holds `both`; OWN's own row holds `own`.
    for (const [id, mal, handle] of [
      [990801, null, 'BOTH'],
      [990802, OWN, 'own'],
    ] as const) {
      await db.execute(sql`INSERT INTO artist (id, name, mal_id)
        VALUES (${id}, ${`Singer ${id}`}, ${mal})`)
      await db.execute(sql`INSERT INTO artist_external_link
        (artist_id, site, url)
        VALUES (${id}, 'X', ${`https://twitter.com/${handle}`})`)
    }
    await db.execute(sql`INSERT INTO staff_media (staff_id, media_type, src, source)
      VALUES (${HELD}, 'poster', 'https://cdn.example/held.jpg', 'mal')`)
  })

  afterAll(cleanup)

  const add = (id: number, name: string) =>
    db.execute(sql`INSERT INTO staff_media
      (staff_id, media_type, src, source, priority)
      VALUES (${id}, 'poster', ${pic(name)}, 'x', 90)`)

  test('fills the pictureless, most credited first, never a shared handle', async () => {
    await run('fill')
    const mine = asked.filter((h) => h in answers)
    expect(mine[0]).toBe('top')
    expect(mine.sort()).toEqual(['low', 'own', 'top'])
    expect(await pictures(TOP)).toEqual([
      { src: pic('top'), source: 'x', priority: 1000, media_type: 'poster' },
    ])
    expect(await pictures(SHARED)).toEqual([])
    expect((await pictures(HELD)).map((r) => r.source)).toEqual(['mal'])
  })

  test('a miss is asked again later; an error on the next run', async () => {
    answers.low = { kind: 'miss' }
    answers.top = { kind: 'error' }
    await run('fill')
    asked = []
    await run('fill')
    expect(asked).toContain('top')
    expect(asked).not.toContain('low')
    clock += 4 * DAY
    asked = []
    await run('fill')
    expect(asked).toContain('low')
    expect(await pictures(LOW)).toEqual([])
  })

  const miss: Profile = { kind: 'miss' }
  const gaps = (handle: string) =>
    times[handle]!.slice(1).map((t, i) => t - times[handle]![i]!)

  test('a cold 404 is asked again, five minutes apart, in the run', async () => {
    answers.top = [miss, miss, { kind: 'picture', url: pic('top') }]
    await run('fill')
    expect(times.top).toHaveLength(3)
    for (const gap of gaps('top')) expect(gap).toBeGreaterThanOrEqual(300_000)
    expect(times.low).toHaveLength(1)
    expect((await pictures(TOP)).map((r) => r.src)).toEqual([pic('top')])
  })

  test('still missing: again in three days, then at the normal interval', async () => {
    answers.top = miss
    const asksAfter = async (days: number) => {
      clock += days * DAY
      times = {}
      await run('fill')
      return times.top?.length ?? 0
    }
    expect(await asksAfter(0)).toBe(3)
    expect(await asksAfter(2)).toBe(0)
    expect(await asksAfter(2)).toBe(3)
    expect(await asksAfter(4)).toBe(0)
    expect(await asksAfter(30)).toBe(3)
  })

  test('retries count in the cap; an unfinished miss is not a tried one', async () => {
    answers.top = miss
    await run('fill', 4)
    expect(asked).toHaveLength(4)
    clock += DAY
    asked = []
    await run('fill')
    expect(asked).toContain('top')
  })

  test('no retry is waited for past the deadline', async () => {
    answers.top = miss
    const start = clock
    await run('fill', undefined, start + 60_000)
    expect(times.top).toHaveLength(1)
    expect(clock).toBe(start)
    await run('fill')
    expect(times.top!.length).toBeGreaterThan(1)
  })

  test('a gone picture is asked about again after a cold 404', async () => {
    await add(TOP, 'old')
    probes[pic('old')] = 'gone'
    await run('check')
    clock += DAY
    answers.top = [miss, miss, { kind: 'picture', url: pic('top') }]
    await run('check')
    expect((await pictures(TOP)).map((r) => r.src)).toEqual([pic('top')])
  })

  test('an answer with the dead URL, or no handle, keeps the picture', async () => {
    await add(TOP, 'old')
    await add(SHARED, 'shared-old')
    probes[pic('old')] = probes[pic('shared-old')] = 'gone'
    answers.top = { kind: 'picture', url: pic('old') }
    for (let day = 0; day < 3; day++) {
      clock += 40 * DAY
      await run('check')
    }
    expect(await pictures(TOP)).toHaveLength(1)
    expect(await pictures(SHARED)).toHaveLength(1)
  })

  test('the daily cap spreads the backlog over days', async () => {
    const [report] = await run('fill', 1)
    expect(asked).toHaveLength(1)
    expect(report!.left).toBeGreaterThanOrEqual(2)
    await run('fill', 1)
    expect(asked).toHaveLength(1)
    clock += DAY
    await run('fill', 1)
    expect(asked).toHaveLength(2)
  })

  test('a refusal ends the requests of the run', async () => {
    answers.top = { kind: 'blocked' }
    const [report] = await run('fill')
    expect(asked).toEqual(['top'])
    expect(report!.error).toContain('refused')
  })

  test('a refusal holds while other requests are in flight', async () => {
    for (let id = 990811; id < 990821; id++) {
      await db.execute(
        sql`INSERT INTO staff (mal_id, name) VALUES (${id}, ${`P ${id}`})`
      )
      await link(id, `more${id}`)
    }
    answers.top = { kind: 'blocked' }
    let open = () => {}
    const wait = new Promise<void>((done) => {
      open = done
    })
    gate = { wait, open }
    const [report] = await run('fill', undefined, undefined, 4)
    // No request starts once the refusal is answered.
    expect(asked.length).toBe(askedAtRefusal)
    expect(asked.length).toBeLessThanOrEqual(4)
    expect(report!.error).toContain('refused')
  })

  test('retries count in the cap and stop at the deadline', async () => {
    retry = 1_000
    await run('fill', 3)
    expect(asked).toHaveLength(2)
    expect(retried).toEqual([true, false])
    clock += 10 * DAY
    asked = []
    retried = []
    retry = 120_000
    await run('fill', undefined, clock + 60_000)
    expect(retried[0]).toBe(false)
  })

  test('two different days are at least 20 hours apart', async () => {
    await add(TOP, 'old')
    probes[pic('old')] = 'gone'
    clock += 13 * 3_600_000
    await run('check')
    clock += 2 * 3_600_000
    await run('check')
    expect(asked).toEqual([])
    clock += 18 * 3_600_000
    await run('check')
    expect((await pictures(TOP)).map((r) => r.src)).toEqual([pic('top')])
  })

  test('gone on two different days: replaced, the old one kept', async () => {
    await add(TOP, 'old')
    probes[pic('old')] = 'gone'
    await run('check')
    await run('check')
    expect(asked).toEqual([])
    clock += DAY
    await run('check')
    expect((await pictures(TOP)).map((r) => r.src)).toEqual([pic('top')])
    const [memory] = await rows(sql`SELECT payload FROM ingest.task
      WHERE task_type = 'images:authors:check' AND entity_id = ${String(TOP)}`)
    expect(JSON.stringify(memory!.payload)).toContain(pic('old'))
  })

  test('retired when the account has no picture, and not put back', async () => {
    await add(TOP, 'old')
    probes[pic('old')] = 'gone'
    answers.top = { kind: 'none' }
    await run('check')
    clock += DAY
    await run('check')
    expect(await pictures(TOP)).toEqual([])
    answers.top = { kind: 'picture', url: pic('old') }
    await run('fill')
    expect(await pictures(TOP)).toEqual([])
  })

  test('gone and missed: retired only on a second missed day', async () => {
    await add(TOP, 'old')
    probes[pic('old')] = 'gone'
    answers.top = { kind: 'miss' }
    await run('check')
    clock += DAY
    await run('check')
    expect(await pictures(TOP)).toHaveLength(1)
    clock += 4 * DAY
    await run('check')
    expect(await pictures(TOP)).toEqual([])
  })

  test('nothing but a gone picture ever retires one', async () => {
    await add(TOP, 'old')
    answers.top = { kind: 'miss' }
    for (const state of ['unknown', 'ok'] as const) {
      probes[pic('old')] = state
      for (let day = 0; day < 3; day++) {
        clock += 40 * DAY
        await run('check')
      }
    }
    expect(asked).toEqual([])
    expect(await pictures(TOP)).toHaveLength(1)
  })

  test('a picture that came back clears the first strike', async () => {
    await add(TOP, 'old')
    probes[pic('old')] = 'gone'
    await run('check')
    probes[pic('old')] = 'ok'
    await run('check')
    probes[pic('old')] = 'gone'
    clock += 40 * DAY
    await run('check')
    expect((await pictures(TOP)).map((r) => r.src)).toEqual([pic('old')])
  })
})
