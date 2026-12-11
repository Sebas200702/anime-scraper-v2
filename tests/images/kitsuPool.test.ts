import { describe, expect, test } from 'bun:test'
import { RateGate } from '../../src/core/rateGate.js'
import { createKitsuClient } from '../../src/libs/images/kitsu/client.js'
import {
  ProxyPool,
  type ProxySource,
} from '../../src/libs/images/kitsu/pool.js'
import { emptyStats } from '../../src/libs/images/kitsu/types.js'
import type { TransportResponse } from '../../src/libs/transport.js'

const source = (
  all: string[],
  available: () => string[] = () => all
): ProxySource => ({
  all: () => all,
  available,
  reportFailure: () => {},
  reportSuccess: () => {},
})

const ok = { status: 200, text: '{"data":[]}', headers: { get: () => null } }

describe('kitsu proxy pool', () => {
  test('one request in flight per proxy: the second checkout waits', async () => {
    let sleeps = 0
    const pool = new ProxyPool(source(['a']), {
      sleep: async () => {
        sleeps++
        if (sleeps === 3) pool.release('a')
      },
    })
    expect(await pool.checkout()).toBe('a')
    expect(await pool.checkout()).toBe('a')
    expect(sleeps).toBe(3)
  })

  test('rotates over the least recently used proxy', async () => {
    let t = 0
    const pool = new ProxyPool(source(['a', 'b', 'c']), { now: () => ++t })
    const got = [
      await pool.checkout(),
      await pool.checkout(),
      await pool.checkout(),
    ]
    expect(new Set(got).size).toBe(3)
  })

  test('retires a proxy after repeated 403/407/429 and keeps the rest', async () => {
    const pool = new ProxyPool(source(['a', 'b']), { retireAfter: 3 })
    expect(pool.reject('a', 0)).toBe(false)
    expect(pool.reject('a', 0)).toBe(false)
    pool.succeed('a')
    expect(pool.reject('a', 0)).toBe(false)
    expect(pool.reject('a', 0)).toBe(false)
    expect(pool.reject('a', 0)).toBe(true)
    expect(pool.retiredCount).toBe(1)
    expect(await pool.checkout()).toBe('b')
    pool.release('b')
    expect(await pool.checkout()).toBe('b')
  })

  test('throws only when every proxy was retired or none exist', async () => {
    const pool = new ProxyPool(source(['a']), { retireAfter: 1 })
    pool.reject('a', 0)
    await expect(pool.checkout()).rejects.toThrow('retirados')
    await expect(new ProxyPool(source([])).checkout()).rejects.toThrow(
      'no tiene proxies'
    )
  })

  test('never sends direct: with every proxy cooling it waits, then uses a proxy', async () => {
    let polls = 0
    const pool = new ProxyPool(
      source(['http://p:1'], () => (++polls < 4 ? [] : ['http://p:1'])),
      { sleep: async () => {} }
    )
    const sent: (string | undefined)[] = []
    const client = createKitsuClient({
      pool,
      cache: { get: async () => null, set: async () => {} },
      stats: emptyStats(),
      gate: new RateGate({ sleep: async () => {} }),
      send: async (req) => {
        sent.push(typeof req.proxy === 'string' ? req.proxy : undefined)
        return ok as unknown as TransportResponse
      },
    })
    await client.getJson('anime', '/anime/1')
    expect(polls).toBeGreaterThanOrEqual(4)
    expect(sent).toEqual(['http://p:1'])
  })

  test('repeated 429 on every proxy retires them and the client stops', async () => {
    let clock = 0
    const pool = new ProxyPool(source(['http://p:1']), {
      retireAfter: 2,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms
      },
    })
    const stats = emptyStats()
    const client = createKitsuClient({
      pool,
      cache: { get: async () => null, set: async () => {} },
      stats,
      gate: new RateGate({ sleep: async () => {} }),
      send: async () => ({
        status: 429,
        text: '',
        headers: { get: () => null },
      }),
    })
    await expect(client.getJson('anime', '/anime/1')).rejects.toThrow(
      'retirados'
    )
    expect(pool.retiredCount).toBe(1)
  })
})
