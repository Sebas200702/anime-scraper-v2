import { describe, expect, test } from 'bun:test'
import { parseGalleryArgs } from '../../src/libs/images/malGalleries/args.js'
import { PROXY_MIN_GAP_MS } from '../../src/libs/images/malGalleries/constants.js'
import { ProxyPacer } from '../../src/libs/images/malGalleries/pacer.js'

const fakeClock = () => {
  let t = 1_000_000
  return {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms
    },
  }
}

const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

describe('ProxyPacer: N in flight per proxy', () => {
  test('never exceeds perProxy in flight on one proxy', async () => {
    const clock = fakeClock()
    const pacer = new ProxyPacer(['http://a:1'], {
      ...clock,
      gapMs: 1,
      perProxy: 3,
    })
    const held: string[] = []
    for (let i = 0; i < 3; i++) held.push((await pacer.acquire()) as string)
    let fourth: string | null | undefined
    const pending = pacer.acquire().then((p) => {
      fourth = p
    })
    await settle()
    expect(fourth).toBeUndefined()
    pacer.report(held[0] as string, 'ok')
    await pending
    expect(fourth).toBe('http://a:1')
  })

  test('peak concurrency across a busy run stays within pool x perProxy', async () => {
    const clock = fakeClock()
    const pool = ['http://a:1', 'http://b:1']
    const pacer = new ProxyPacer(pool, { ...clock, gapMs: 1, perProxy: 2 })
    const inflight = new Map<string, number>()
    let peak = 0
    const work = async () => {
      for (let i = 0; i < 20; i++) {
        const p = (await pacer.acquire()) as string
        inflight.set(p, (inflight.get(p) ?? 0) + 1)
        peak = Math.max(peak, inflight.get(p) as number)
        await Promise.resolve()
        await Promise.resolve()
        inflight.set(p, (inflight.get(p) as number) - 1)
        pacer.report(p, 'ok')
      }
    }
    await Promise.all(Array.from({ length: 8 }, work))
    expect(peak).toBeLessThanOrEqual(2)
    expect(peak).toBe(2)
  })

  test('spreads over idle proxies before stacking a second request', async () => {
    const clock = fakeClock()
    const pacer = new ProxyPacer(['http://a:1', 'http://b:1'], {
      ...clock,
      gapMs: 1,
      perProxy: 3,
    })
    const first = await pacer.acquire()
    const second = await pacer.acquire()
    expect(new Set([first, second]).size).toBe(2)
  })

  test('start gap between two requests on one proxy is respected even when slots are free', async () => {
    const clock = fakeClock()
    const pacer = new ProxyPacer(['http://a:1'], {
      ...clock,
      gapMs: 1000,
      perProxy: 3,
    })
    const starts: number[] = []
    for (let i = 0; i < 3; i++) {
      await pacer.acquire()
      starts.push(clock.now())
    }
    const [s0, s1, s2] = starts as [number, number, number]
    expect(s1 - s0).toBeGreaterThanOrEqual(1000)
    expect(s2 - s1).toBeGreaterThanOrEqual(1000)
  })

  test('a retired proxy hands out nothing, and an empty pool returns null (never direct)', async () => {
    const clock = fakeClock()
    const pacer = new ProxyPacer(['http://a:1'], {
      ...clock,
      gapMs: 1,
      perProxy: 3,
    })
    for (let i = 0; i < 3; i++) {
      const p = (await pacer.acquire()) as string
      pacer.report(p, 'blocked')
      clock.sleep(15 * 60_000 + 1)
    }
    expect(await pacer.acquire()).toBeNull()
    expect(await new ProxyPacer([], { ...clock }).acquire()).toBeNull()
  })

  test('default gap between request starts is 1 s', () => {
    expect(PROXY_MIN_GAP_MS).toBe(1000)
  })
})

describe('parseGalleryArgs: --per-proxy / --gap-ms', () => {
  test('defaults: 3 per proxy, 1000 ms gap', () => {
    const args = parseGalleryArgs([])
    expect(args.perProxy).toBe(3)
    expect(args.gapMs).toBe(1000)
  })

  test('accepts overrides and rejects bad values', () => {
    const args = parseGalleryArgs(['--per-proxy', '5', '--gap-ms', '500'])
    expect(args.perProxy).toBe(5)
    expect(args.gapMs).toBe(500)
    expect(() => parseGalleryArgs(['--per-proxy', '0'])).toThrow()
    expect(() => parseGalleryArgs(['--gap-ms', 'x'])).toThrow()
  })
})
