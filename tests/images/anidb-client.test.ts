import { describe, expect, test } from 'bun:test'
import { gzipSync } from 'node:zlib'
import { createCharacterSource } from '../../src/libs/images/anidb/client.js'

const memoryCache = () => {
  const store = new Map<number, Uint8Array>()
  return {
    has: (aid: number) => store.has(aid),
    read: async (aid: number) => {
      const b = store.get(aid)
      return b ? Buffer.from(b).toString('utf8') : undefined
    },
    write: async (aid: number, bytes: Uint8Array) => {
      store.set(aid, bytes)
    },
  }
}
const enc = (s: string) => new Uint8Array(gzipSync(Buffer.from(s)))

const setup = (
  responses: { status: number; body: string }[],
  extra: Record<string, unknown> = {}
) => {
  const calls: number[] = []
  const sleeps: number[] = []
  let clock = 0
  const queue = [...responses]
  const source = createCharacterSource({
    client: 'c',
    clientver: '1',
    cache: memoryCache(),
    fetchResponse: async () => {
      calls.push(clock)
      const r = queue.shift() ?? { status: 200, body: '<anime/>' }
      return { status: r.status, bytes: enc(r.body) }
    },
    sleep: async (ms: number) => {
      sleeps.push(ms)
      clock += ms
    },
    now: () => clock,
    ...extra,
  })
  return { source, calls, sleeps }
}

describe('character source rate and abort rules', () => {
  test('waits 2.5 s between live requests', async () => {
    const { source, calls } = setup([])
    await source.get(1)
    await source.get(2)
    expect(calls[1]! - calls[0]!).toBeGreaterThanOrEqual(2500)
  })
  test('cached anime never hit the network', async () => {
    const { source, calls } = setup([])
    await source.get(1)
    await source.get(1)
    expect(calls).toHaveLength(1)
    expect(source.stats.cached).toBe(1)
  })
  test('a ban stops the run', async () => {
    const { source, calls } = setup([
      { status: 200, body: '<error code="500">Banned</error>' },
    ])
    expect(await source.get(1)).toBeUndefined()
    expect(source.stopReason).toMatch(/ban/i)
    await source.get(2)
    expect(calls).toHaveLength(1)
  })
  test('error code 555 stops the run', async () => {
    const { source } = setup([
      { status: 200, body: '<error code="555">Banned</error>' },
    ])
    await source.get(1)
    expect(source.stopReason).toBeDefined()
  })
  test('HTTP 500 stops the run at once', async () => {
    const { source } = setup([{ status: 500, body: '' }])
    await source.get(1)
    expect(source.stopReason).toMatch(/500/)
  })
  test('not-found is cached and does not stop', async () => {
    const { source } = setup([
      { status: 200, body: '<error code="330">Anime not found</error>' },
    ])
    await source.get(1)
    expect(source.stopReason).toBeUndefined()
    await source.get(1)
    expect(source.stats.cached).toBe(1)
  })
  test('--max-requests caps live calls and flags the budget', async () => {
    const { source, calls } = setup([], { maxRequests: 2 })
    await source.get(1)
    await source.get(2)
    expect(await source.get(3)).toBeUndefined()
    expect(calls).toHaveLength(2)
    expect(source.budgetReached).toBe(true)
  })
  test('fromCacheOnly makes zero requests', async () => {
    const { source, calls } = setup([], { fromCacheOnly: true })
    expect(await source.get(1)).toBeUndefined()
    expect(calls).toHaveLength(0)
  })
})
