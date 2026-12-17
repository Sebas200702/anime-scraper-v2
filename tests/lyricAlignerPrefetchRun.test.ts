import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDailyBudget } from '../src/libs/lyric-aligner/budget.js'
import {
  MAX_CONSECUTIVE_ERRORS,
  runPrefetch,
} from '../src/libs/lyric-aligner/prefetch/run.js'
import type { PrefetchCandidate } from '../src/libs/lyric-aligner/prefetch/select.js'
import { loadPrefetchState } from '../src/libs/lyric-aligner/prefetch/state.js'

const dir = mkdtempSync(join(tmpdir(), 'prefetch-'))
let counter = 0
const file = (name: string) => join(dir, `${counter++}-${name}.json`)
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))

const song = (
  musicId: number,
  popularityRank: number | null,
  members: number | null = null
): PrefetchCandidate => ({
  musicId,
  versionId: musicId * 10,
  versionMusicId: musicId,
  popularityRank,
  members,
})

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status })
const lyrics = (synced: boolean) => ({ data: { lyrics: { synced } } })

describe('runPrefetch', () => {
  const setup = (max: number, responses: (id: number) => Response | Error) => {
    const sleeps: number[] = []
    const urls: string[] = []
    const state = loadPrefetchState(file('run'))
    const budget = createDailyBudget({ path: file('budget'), max })
    const base = {
      baseUrl: 'http://x',
      skipped: 2,
      limit: 100,
      sleepMs: 100,
      state,
      budget,
      sleep: async (ms: number) => void sleeps.push(ms),
      fetchFn: async (url: string) => {
        urls.push(url)
        const id = Number(/music\/(\d+)\//.exec(url)?.[1])
        const out = responses(id)
        if (out instanceof Error) throw out
        return out
      },
    }
    return { base, sleeps, urls, state, budget }
  }

  test('counts outcomes, throttles at >= 2s, records state, spends budget', async () => {
    const t = setup(0, (id) =>
      id === 1
        ? json(200, lyrics(true))
        : id === 2
          ? json(200, lyrics(false))
          : json(200, { data: { lyrics: null } })
    )
    const report = await runPrefetch({
      ...t.base,
      queue: [song(1, 1), song(2, 2), song(3, 3)],
    })
    expect(report).toMatchObject({
      synced: 1,
      plain: 1,
      none: 1,
      error: 0,
      skipped: 2,
      attempted: 3,
      stopped: 'done',
    })
    expect(t.sleeps).toEqual([2000, 2000])
    expect(t.urls[0]).toBe('http://x/api/music/1/lyrics?cut=version:10')
    expect(t.state.shouldTry(1)).toBe(false)
    expect(t.state.shouldTry(3)).toBe(false)
  })

  test('honours --limit', async () => {
    const t = setup(0, () => json(200, lyrics(true)))
    const report = await runPrefetch({
      ...t.base,
      limit: 2,
      queue: [song(1, 1), song(2, 2), song(3, 3)],
    })
    expect(report.attempted).toBe(2)
  })

  test('stops when the daily budget is reached', async () => {
    const t = setup(2, () => json(200, lyrics(true)))
    const report = await runPrefetch({
      ...t.base,
      queue: [song(1, 1), song(2, 2), song(3, 3)],
    })
    expect(report).toMatchObject({
      attempted: 2,
      stopped: 'budget',
      remainingBudget: 0,
    })
  })

  test('aborts after 5 consecutive errors and backs off on throttling', async () => {
    const t = setup(0, () => json(429, {}))
    const queue = Array.from({ length: 9 }, (_, i) => song(i + 1, i + 1))
    const report = await runPrefetch({ ...t.base, queue })
    expect(report).toMatchObject({
      attempted: MAX_CONSECUTIVE_ERRORS,
      error: MAX_CONSECUTIVE_ERRORS,
      stopped: 'errors',
    })
    expect(t.sleeps).toContain(30_000)
    expect(t.sleeps).toContain(60_000)
    expect(t.state.shouldTry(1)).toBe(false)
  })

  test('a success resets the error streak; network failures are errors', async () => {
    const t = setup(0, (id) =>
      id % 2 ? new Error('down') : json(200, lyrics(true))
    )
    const queue = Array.from({ length: 8 }, (_, i) => song(i + 1, i + 1))
    const report = await runPrefetch({ ...t.base, queue })
    expect(report).toMatchObject({ error: 4, synced: 4, stopped: 'done' })
  })

  test('stops on an aborted signal', async () => {
    const t = setup(0, () => json(200, lyrics(true)))
    const controller = new AbortController()
    controller.abort()
    const report = await runPrefetch({
      ...t.base,
      signal: controller.signal,
      queue: [song(1, 1)],
    })
    expect(report).toMatchObject({ attempted: 0, stopped: 'interrupted' })
  })
})
