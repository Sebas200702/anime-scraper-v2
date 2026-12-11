import { describe, expect, test } from 'bun:test'
import { RateGate } from '../../src/core/rateGate.js'
import type { DiskCache } from '../../src/libs/images/kitsu/cache.js'
import { createKitsuClient } from '../../src/libs/images/kitsu/client.js'
import { ProxyPool } from '../../src/libs/images/kitsu/pool.js'
import { emptyStats } from '../../src/libs/images/kitsu/types.js'
import type { TransportResponse } from '../../src/libs/transport.js'

const memoryCache = (): DiskCache & { store: Map<string, string> } => {
  const store = new Map<string, string>()
  return {
    store,
    get: async (k, key) => store.get(`${k}|${key}`) ?? null,
    set: async (k, key, body) => {
      store.set(`${k}|${key}`, body)
    },
  }
}

const reply = (status: number, text = '{"data":[]}', length?: string) =>
  ({
    status,
    text,
    headers: {
      get: (n: string) => (n === 'content-length' ? (length ?? null) : null),
    },
  }) as TransportResponse

const fakeSource = (urls: string[]) => ({
  all: () => urls,
  available: () => urls,
  reportFailure: () => {},
  reportSuccess: () => {},
})

const build = (statuses: number[]) => {
  const cache = memoryCache()
  const stats = emptyStats()
  const calls: { url: string; proxy?: unknown; ua?: string }[] = []
  let i = 0
  const urls = ['http://p1:1', 'http://p2:2']
  const pool = new ProxyPool(fakeSource(urls), { sleep: async () => {} })
  const client = createKitsuClient({
    pool,
    cache,
    stats,
    gate: new RateGate({ sleep: async () => {} }),
    sleep: async () => {},
    send: async (req) => {
      calls.push({
        url: req.url,
        proxy: req.proxy,
        ua: req.headers['User-Agent'],
      })
      return reply(statuses[Math.min(i++, statuses.length - 1)] ?? 200)
    },
  })
  return { client, cache, stats, calls, pool }
}

describe('kitsu client', () => {
  test('sends a User-Agent and caches the raw response', async () => {
    const t = build([200])
    await t.client.getJson('anime', '/anime/1')
    await t.client.getJson('anime', '/anime/1')
    expect(t.calls).toHaveLength(1)
    expect(t.calls[0]?.ua).toContain('anidev-scraper')
    expect(t.stats.cacheHits).toBe(1)
  })

  test('429 retries on another proxy and succeeds', async () => {
    const t = build([429, 200])
    const json = await t.client.getJson('anime', '/anime/2')
    expect(json).toEqual({ data: [] })
    expect(t.calls).toHaveLength(2)
    expect(t.calls[0]?.proxy).not.toBe(t.calls[1]?.proxy)
    expect(t.calls.every((c) => typeof c.proxy === 'string')).toBe(true)
  })

  test('gives up after repeated failures without caching', async () => {
    const t = build([500])
    expect(await t.client.getJson('anime', '/anime/3')).toBeNull()
    expect(t.stats.errors).toBe(1)
    expect(t.cache.store.size).toBe(0)
  })

  test('HEAD content-length is read and cached', async () => {
    const t = build([200])
    const cache = t.cache
    await cache.set('head', 'https://x/img.jpg', '30953')
    expect(await t.client.probe().head('https://x/img.jpg')).toBe(30953)
    expect(t.calls).toHaveLength(0)
  })
})
