import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from '../scripts/lyrics-enqueue-popular.js'
import { createDailyBudget } from '../src/libs/lyric-aligner/budget.js'
import { ENQUEUED_AT } from '../src/libs/lyric-aligner/db/enqueue-sql.js'
import {
  RESTAMP_SQL,
  type RestampTarget,
  foundTargets,
  restampCuts,
} from '../src/libs/lyric-aligner/prefetch/restamp.js'
import { runPrefetch } from '../src/libs/lyric-aligner/prefetch/run.js'
import { loadPrefetchState } from '../src/libs/lyric-aligner/prefetch/state.js'

const dir = mkdtempSync(join(tmpdir(), 'restamp-'))
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))

const song = (musicId: number) => ({
  musicId,
  versionId: musicId * 10,
  versionMusicId: musicId,
  popularityRank: musicId,
  members: null,
})
const reply = (id: number) => {
  const body =
    id === 2
      ? { data: { lyrics: null } }
      : { data: { lyrics: { synced: id !== 3 } } }
  return new Response(JSON.stringify(body), { status: 200 })
}

describe('prefetch restamp', () => {
  const run = async (restamp: (t: RestampTarget[]) => Promise<number>) => {
    const logs: string[] = []
    await runPrefetch({
      baseUrl: 'http://x',
      queue: [song(1), song(2), song(3)],
      skipped: 0,
      limit: 10,
      sleepMs: 0,
      state: loadPrefetchState(join(dir, `s-${Math.random()}.json`)),
      budget: createDailyBudget({
        path: join(dir, `b-${Math.random()}`),
        max: 0,
      }),
      sleep: async () => {},
      fetchFn: async (url) => reply(Number(/music\/(\d+)\//.exec(url)?.[1])),
      restamp,
      log: (line) => logs.push(line),
    })
    return logs
  }

  test('restamps only found songs (synced and plain), not none', async () => {
    const seen: number[] = []
    await run(async (targets) => {
      seen.push(...targets.map((t) => t.musicId))
      return targets.length
    })
    expect(seen).toEqual([1, 3])
  })

  test('a failing restamp is logged and never stops the run', async () => {
    const logs = await run(async () => {
      throw new Error('db down')
    })
    expect(logs.filter((l) => l.includes('restamp failed'))).toHaveLength(2)
    expect(logs.some((l) => l.includes('music 3: plain'))).toBe(true)
  })

  test('SQL targets pending, never-attempted, line-less cuts inside the window', () => {
    expect(RESTAMP_SQL).toContain(`SET updated_at = '${ENQUEUED_AT}'`)
    for (const part of [
      "status = 'pending'",
      'attempts = 0',
      'lines IS NULL',
      `updated_at > '${ENQUEUED_AT}'`,
      't.touched_at + make_interval',
    ])
      expect(RESTAMP_SQL).toContain(part)
  })

  test('restampCuts passes ids and times, skips empty, counts on dry run', async () => {
    const calls: { sql: string; params: unknown[] }[] = []
    const pool = {
      query: async (sql: string, params: unknown[]) => {
        calls.push({ sql, params })
        return { rowCount: 4, rows: [{ n: 7 }] }
      },
    }
    const at = new Date('2026-12-13T10:00:00Z')
    expect(await restampCuts(pool as never, [])).toBe(0)
    expect(calls).toHaveLength(0)
    expect(
      await restampCuts(pool as never, [{ musicId: 5, touchedAt: at }])
    ).toBe(4)
    expect(calls[0]?.params).toEqual([[5], [at.toISOString()]])
    expect(
      await restampCuts(pool as never, [{ musicId: 5, touchedAt: at }], true)
    ).toBe(7)
    expect(calls[1]?.sql).toContain('count(*)')
  })

  test('foundTargets lists only found songs with their time', () => {
    const state = loadPrefetchState(
      join(dir, 'found.json'),
      () => new Date('2026-12-13T10:00:00Z')
    )
    state.record(1, 'found')
    state.record(2, 'none')
    state.record(3, 'error')
    expect(foundTargets(state)).toEqual([
      { musicId: 1, touchedAt: new Date('2026-12-13T10:00:00Z') },
    ])
  })

  test('enqueue CLI: --restamp needs no --limit, rejects both together', () => {
    expect(parseArgs(['--restamp'])).toMatchObject({ restamp: true, limit: 0 })
    expect(parseArgs(['--restamp', '--dry-run']).dryRun).toBe(true)
    expect(parseArgs(['--limit', '5']).restamp).toBe(false)
    expect(() => parseArgs(['--restamp', '--limit', '5'])).toThrow('usage')
    expect(() => parseArgs([])).toThrow('usage')
  })
})
