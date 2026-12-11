import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AnilistClient } from '../../src/libs/images/anilist/client.js'
import { PacedProxyPool } from '../../src/libs/images/anilist/pool.js'

const reply = (
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
) => ({
  status,
  headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
  text: JSON.stringify(body),
})

const fakeClock = () => {
  let now = 0
  return {
    now: () => now,
    sleep: async (ms: number) => {
      now += ms
    },
  }
}

describe('PacedProxyPool', () => {
  it('refuses an empty pool instead of going direct', () => {
    expect(() => new PacedProxyPool([])).toThrow()
  })

  it('keeps one request in flight per proxy and spaces reuse under the quota', async () => {
    const clock = fakeClock()
    const pool = new PacedProxyPool(['a', 'b'], clock)
    const first = await pool.acquire()
    const second = await pool.acquire()
    expect([first.url, second.url].sort()).toEqual(['a', 'b'])
    // both proxies are busy: a third acquire waits until one is released
    let third: string | undefined
    const pending = pool.acquire().then((lease) => {
      third = lease.url
    })
    await clock.sleep(100)
    expect(third).toBeUndefined()
    first.ok()
    await pending
    expect(third).toBe(first.url)
  })

  it('waits when every proxy is paused instead of returning no proxy', async () => {
    const clock = fakeClock()
    const pool = new PacedProxyPool(['a'], { ...clock, maxStrikes: 5 })
    const lease = await pool.acquire()
    lease.rateLimited(30_000)
    const before = clock.now()
    const next = await pool.acquire()
    expect(next.url).toBe('a')
    expect(clock.now() - before).toBeGreaterThanOrEqual(30_000)
  })

  it('retires a proxy after repeated 403/407/429 and keeps the others', async () => {
    const clock = fakeClock()
    const pool = new PacedProxyPool(['a', 'b'], { ...clock, maxStrikes: 2 })
    for (let i = 0; i < 2; i++) {
      const lease = await pool.acquire()
      if (lease.url === 'a') lease.refused()
      else {
        lease.ok()
        i--
      }
    }
    expect(pool.aliveCount()).toBe(1)
    for (let i = 0; i < 3; i++) {
      const lease = await pool.acquire()
      expect(lease.url).toBe('b')
      lease.ok()
    }
  })

  it('throws once every proxy is retired', async () => {
    const pool = new PacedProxyPool(['a'], { ...fakeClock(), maxStrikes: 1 })
    ;(await pool.acquire()).refused()
    await expect(pool.acquire()).rejects.toThrow()
  })
})

describe('AnilistClient', () => {
  const setup = (responses: ReturnType<typeof reply>[]) => {
    const dir = mkdtempSync(join(tmpdir(), 'anilist-cache-'))
    const clock = fakeClock()
    const calls: string[] = []
    const pool = new PacedProxyPool(['p1', 'p2', 'p3'], {
      minIntervalMs: 0,
      ...clock,
    })
    const client = new AnilistClient({
      pool,
      cacheDir: dir,
      send: async (req) => {
        calls.push(String(req.proxy))
        return responses.shift() ?? reply(500, {})
      },
    })
    return { client, calls, dir }
  }

  it('retries a 429 on another proxy and caches the raw response', async () => {
    const { client, calls, dir } = setup([
      reply(429, { errors: [] }, { 'retry-after': '60' }),
      reply(200, { data: { ok: 1 } }),
    ])
    const first = await client.query('characters', 'query{x}', {})
    expect(first.data).toEqual({ ok: 1 })
    expect(first.fromCache).toBe(false)
    expect(new Set(calls).size).toBe(2)
    expect(calls.every((proxy) => proxy.startsWith('p'))).toBe(true)

    const second = await client.query('characters', 'query{x}', {})
    expect(second.fromCache).toBe(true)
    expect(calls).toHaveLength(2)
    expect(readdirSync(join(dir, 'characters'))).toHaveLength(1)
    rmSync(dir, { recursive: true, force: true })
  })

  it('treats a 404 with a GraphQL body as an empty cached result', async () => {
    const { client, dir } = setup([
      reply(404, { data: null, errors: [{ message: 'Not Found.' }] }),
    ])
    const result = await client.query('voice', 'query{y}', {})
    expect(result.data).toBeNull()
    rmSync(dir, { recursive: true, force: true })
  })

  it('throws when every attempt fails', async () => {
    const { client, dir } = setup([
      reply(500, {}),
      reply(500, {}),
      reply(500, {}),
      reply(500, {}),
      reply(500, {}),
      reply(500, {}),
    ])
    await expect(client.query('characters', 'query{z}', {})).rejects.toThrow()
    rmSync(dir, { recursive: true, force: true })
  })
})
