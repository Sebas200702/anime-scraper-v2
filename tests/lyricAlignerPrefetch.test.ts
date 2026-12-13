import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  type Outcome,
  classifyResponse,
} from '../src/libs/lyric-aligner/prefetch/classify.js'
import {
  type PrefetchCandidate,
  selectPrefetch,
} from '../src/libs/lyric-aligner/prefetch/select.js'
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

describe('selectPrefetch', () => {
  test('orders by rank, then members; unranked last; drops mismatched versions', () => {
    const state = loadPrefetchState(file('s'))
    const { queue, skipped } = selectPrefetch(
      [
        song(1, null),
        song(2, 5, 10),
        song(3, 5, 99),
        song(4, 1),
        { ...song(5, 1), versionMusicId: 9 },
      ],
      state
    )
    expect(queue.map((c) => c.musicId)).toEqual([4, 3, 2, 1])
    expect(skipped).toBe(0)
  })

  test('skips songs the state says not to retry yet', () => {
    const state = loadPrefetchState(file('s'))
    state.record(1, 'found')
    const { queue, skipped } = selectPrefetch([song(1, 1), song(2, 2)], state)
    expect(queue.map((c) => c.musicId)).toEqual([2])
    expect(skipped).toBe(1)
  })
})

describe('prefetch state retry rules', () => {
  const day = 86_400_000
  const at = (t: number) => () => new Date(t)
  const start = Date.parse('2026-12-01T10:00:00Z')

  test('found is final, error retries after 1 day, none after 30 days', () => {
    const path = file('retry')
    const first = loadPrefetchState(path, at(start))
    first.record(1, 'found')
    first.record(2, 'error')
    first.record(3, 'none')
    const check = (t: number) => loadPrefetchState(path, at(t))
    const soon = check(start + day - 1)
    expect([1, 2, 3].map((id) => soon.shouldTry(id))).toEqual([
      false,
      false,
      false,
    ])
    const nextDay = check(start + day)
    expect([1, 2, 3].map((id) => nextDay.shouldTry(id))).toEqual([
      false,
      true,
      false,
    ])
    const later = check(start + 30 * day)
    expect([1, 2, 3].map((id) => later.shouldTry(id))).toEqual([
      false,
      true,
      true,
    ])
    expect(later.shouldTry(99)).toBe(true)
  })
})

describe('classifyResponse', () => {
  test.each<[number, unknown, Outcome, boolean]>([
    [200, lyrics(true), 'synced', false],
    [200, lyrics(false), 'plain', false],
    [200, { data: { lyrics: null } }, 'none', false],
    [200, { nope: 1 }, 'error', false],
    [404, {}, 'error', false],
    [429, {}, 'error', true],
    [503, {}, 'error', true],
  ])('status %i -> %s', async (status, body, outcome, throttled) => {
    expect(await classifyResponse(json(status, body))).toEqual({
      outcome,
      throttled,
    })
  })

  test('unparseable body is an error', async () => {
    const result = await classifyResponse(
      new Response('<html>', { status: 200 })
    )
    expect(result.outcome).toBe('error')
  })
})
