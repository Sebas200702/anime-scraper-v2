import { describe, expect, test } from 'bun:test'
import { RateGate } from '../../src/core/rateGate.js'
import {
  NoProxiesError,
  createProxyPool,
} from '../../src/libs/images/mangadex/pool.js'

const res = (status: number) => ({
  status,
  text: '{}',
  headers: { get: () => null },
})

const source = (urls: string[]) => {
  // Contador, no reloj: dos usos en el mismo milisegundo conservan el orden.
  let uses = 0
  const state = urls.map((url) => ({
    url,
    failures: 0,
    cooldownUntil: 0,
    lastUsed: 0,
  }))
  return {
    state,
    proxies: state,
    acquire: () => {
      const live = state
        .filter((p) => p.failures < 10 && Date.now() >= p.cooldownUntil)
        .sort((a, b) => a.lastUsed - b.lastUsed)[0]
      if (live) live.lastUsed = ++uses
      return live
    },
    reportFailure: (url: string) => {
      const p = state.find((x) => x.url === url)
      if (p) {
        p.failures++
      }
    },
    reportSuccess: (url: string) => {
      const p = state.find((x) => x.url === url)
      if (p) p.failures = Math.max(0, p.failures - 1)
    },
  }
}

describe('image proxy pool', () => {
  test('every request carries a proxy, never direct', async () => {
    const seen: (string | undefined)[] = []
    const pool = createProxyPool({
      proxies: source(['http://p1:1', 'http://p2:2']),
      gate: new RateGate(),
      http: async (_u, o) => (seen.push(o?.proxy), res(200)),
      limits: { perMinute: 1000 },
    })
    await pool.request('https://example.com/a')
    await pool.request('https://example.com/b')
    expect(seen.every((p) => typeof p === 'string')).toBe(true)
    expect(new Set(seen).size).toBe(2) // LRU rotation
  })

  test('all proxies cooling down: waits and retries, never goes direct', async () => {
    const src = source(['http://p1:1'])
    src.state[0]!.cooldownUntil = Date.now() + 1_000_000
    let waits = 0
    const seen: (string | undefined)[] = []
    const pool = createProxyPool({
      proxies: src,
      gate: new RateGate(),
      http: async (_u, o) => (seen.push(o?.proxy), res(200)),
      limits: { perMinute: 1000 },
      wait: async () => {
        waits++
        if (waits === 3) src.state[0]!.cooldownUntil = 0
      },
    })
    await pool.request('https://example.com/a')
    expect(waits).toBe(3)
    expect(seen).toEqual(['http://p1:1'])
  })

  test('empty pool refuses instead of going direct', async () => {
    const pool = createProxyPool({
      proxies: source([]),
      gate: new RateGate(),
      http: async () => res(200),
      limits: { perMinute: 10 },
    })
    await expect(pool.request('https://example.com')).rejects.toBeInstanceOf(
      NoProxiesError
    )
  })

  test('retires a proxy after repeated 429/403/407 and carries on with the rest', async () => {
    const src = source(['http://bad:1', 'http://good:2'])
    const pool = createProxyPool({
      proxies: src,
      gate: new RateGate(),
      http: async (_u, o) =>
        o?.proxy === 'http://bad:1' ? res(429) : res(200),
      limits: { perMinute: 1000 },
      strikeLimit: 2,
      wait: async () => {},
    })
    for (let i = 0; i < 6; i++)
      expect((await pool.request('https://example.com')).status).toBe(200)
    expect(pool.stats.retired).toBe(1)
    expect(src.state[0]!.failures).toBeGreaterThanOrEqual(10)
  })

  test('one request in flight per proxy', async () => {
    const active = new Map<string, number>()
    let peak = 0
    const pool = createProxyPool({
      proxies: source(['http://p1:1', 'http://p2:2']),
      gate: new RateGate(),
      http: async (_u, o) => {
        const k = o?.proxy ?? ''
        active.set(k, (active.get(k) ?? 0) + 1)
        peak = Math.max(peak, active.get(k) ?? 0)
        await new Promise((r) => setTimeout(r, 5))
        active.set(k, (active.get(k) ?? 1) - 1)
        return res(200)
      },
      limits: { perMinute: 1000 },
      wait: async () => new Promise((r) => setTimeout(r, 1)),
    })
    await Promise.all(
      Array.from({ length: 8 }, () => pool.request('https://example.com'))
    )
    expect(peak).toBe(1)
  })
})
