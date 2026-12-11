import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fetchGalleryPage } from '../../src/libs/images/malGalleries/client.js'
import { ProxyPacer } from '../../src/libs/images/malGalleries/pacer.js'

const PAGE = `<html>myanimelist ${'x'.repeat(6000)}<a class="js-picture-gallery" href="https://cdn.myanimelist.net/images/anime/1/2l.jpg"></a></html>`

const fakeClock = () => {
  let t = 1_000_000
  return {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms
    },
    advance: (ms: number) => {
      t += ms
    },
  }
}

describe('ProxyPacer', () => {
  test('keeps at least the gap between two requests on the same proxy', async () => {
    const clock = fakeClock()
    const pacer = new ProxyPacer(['http://p1:1'], { ...clock, gapMs: 2000 })
    const first = clock.now()
    const p = (await pacer.acquire()) as string
    expect(clock.now()).toBe(first)
    pacer.report(p, 'ok')
    await pacer.acquire()
    expect(clock.now() - first).toBe(2000)
  })

  test('spreads requests over distinct proxies before reusing one', async () => {
    const clock = fakeClock()
    const pacer = new ProxyPacer(['http://a:1', 'http://b:1', 'http://c:1'], {
      ...clock,
      gapMs: 2000,
    })
    const start = clock.now()
    const used = [
      await pacer.acquire(),
      await pacer.acquire(),
      await pacer.acquire(),
    ]
    expect(new Set(used).size).toBe(3)
    expect(clock.now()).toBe(start)
  })

  test('a 429 retires the proxy for a while, then it comes back', async () => {
    const clock = fakeClock()
    const pacer = new ProxyPacer(['http://a:1', 'http://b:1'], {
      ...clock,
      gapMs: 10,
    })
    const a = (await pacer.acquire()) as string
    pacer.report(a, 'rate_limited')
    for (let i = 0; i < 5; i++) {
      const p = await pacer.acquire()
      expect(p).not.toBe(a)
      pacer.report(p as string, 'ok')
    }
    clock.advance(10 * 60_000)
    const seen = new Set<string | null>()
    for (let i = 0; i < 4; i++) {
      const p = (await pacer.acquire()) as string
      seen.add(p)
      pacer.report(p, 'ok')
    }
    expect(seen.has(a)).toBe(true)
  })

  test('three consecutive bans retire a proxy for the whole run; empty pool returns null', async () => {
    const clock = fakeClock()
    const pacer = new ProxyPacer(['http://a:1'], { ...clock, gapMs: 1 })
    for (let i = 0; i < 3; i++) {
      const p = (await pacer.acquire()) as string
      pacer.report(p, 'blocked')
      clock.advance(60 * 60_000)
    }
    expect(await pacer.acquire()).toBeNull()
    expect(pacer.stats().retired).toBe(1)
  })

  test('tracks the consecutive ban streak and resets it on success', async () => {
    const clock = fakeClock()
    const pacer = new ProxyPacer(['http://a:1', 'http://b:1'], {
      ...clock,
      gapMs: 1,
    })
    pacer.report('http://a:1', 'rate_limited')
    pacer.report('http://b:1', 'blocked')
    expect(pacer.stats().banStreak).toBe(2)
    pacer.report('http://a:1', 'ok')
    expect(pacer.stats().banStreak).toBe(0)
  })
})

describe('ProxyPacer: one request in flight per proxy', () => {
  test('a busy proxy is not handed out again until its request is reported', async () => {
    const clock = fakeClock()
    const pacer = new ProxyPacer(['http://a:1'], { ...clock, gapMs: 1 })
    const first = (await pacer.acquire()) as string
    let second: string | null | undefined
    const pending = pacer.acquire().then((p) => {
      second = p
    })
    await Promise.resolve()
    await Promise.resolve()
    expect(second).toBeUndefined()
    pacer.report(first, 'ok')
    await pending
    expect(second).toBe(first)
  })
})

describe('fetchGalleryPage', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mal-gal-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const setup = (responses: Array<{ status: number; text?: string }>) => {
    const clock = fakeClock()
    const calls: Array<{ url: string; proxy: string }> = []
    const pacer = new ProxyPacer(['http://a:1', 'http://b:1', 'http://c:1'], {
      ...clock,
      gapMs: 1,
    })
    const send = async (req: { url: string; proxy: string }) => {
      calls.push(req)
      const r = responses[Math.min(calls.length - 1, responses.length - 1)]
      return { status: r?.status ?? 500, text: r?.text ?? '', location: null }
    }
    return { deps: { send, pacer, cacheDir: dir, maxAttempts: 4 }, calls }
  }

  test('200 returns the html and caches it; a second call does not hit the network', async () => {
    const { deps, calls } = setup([{ status: 200, text: PAGE }])
    const first = await fetchGalleryPage('anime', 1535, deps)
    expect(first).toEqual({ status: 'ok', html: PAGE, cached: false })
    expect(readFileSync(join(dir, 'anime', '1535.html'), 'utf8')).toBe(PAGE)
    const second = await fetchGalleryPage('anime', 1535, deps)
    expect(second).toEqual({ status: 'ok', html: PAGE, cached: true })
    expect(calls.length).toBe(1)
    expect(calls[0]?.url).toBe('https://myanimelist.net/anime/1535/_/pics')
  })

  test('404 is reported, cached as a marker and never refetched', async () => {
    const { deps, calls } = setup([{ status: 404, text: 'nf' }])
    expect(await fetchGalleryPage('character', 9, deps)).toEqual({
      status: 'not_found',
      cached: false,
    })
    expect(existsSync(join(dir, 'character', '9.404'))).toBe(true)
    expect(await fetchGalleryPage('character', 9, deps)).toEqual({
      status: 'not_found',
      cached: true,
    })
    expect(calls.length).toBe(1)
  })

  test('429 then 200: retries on another proxy and the banned one is retired', async () => {
    const { deps, calls } = setup([
      { status: 429 },
      { status: 200, text: PAGE },
    ])
    const out = await fetchGalleryPage('people', 5, deps)
    expect(out.status).toBe('ok')
    expect(calls.length).toBe(2)
    expect(calls[0]?.proxy).not.toBe(calls[1]?.proxy)
    expect(deps.pacer.stats().retired).toBe(0)
    expect(deps.pacer.stats().banStreak).toBe(0)
  })

  test('gives up after maxAttempts and reports failure without caching', async () => {
    const { deps, calls } = setup([{ status: 503 }])
    const out = await fetchGalleryPage('anime', 1, deps)
    expect(out.status).toBe('failed')
    expect(calls.length).toBe(4)
    expect(existsSync(join(dir, 'anime', '1.html'))).toBe(false)
  })

  test('never sends a request without a proxy (empty or fully retired pool)', async () => {
    const clock = fakeClock()
    let sent = 0
    const send = async () => {
      sent++
      return { status: 200, text: PAGE, location: null }
    }
    const empty = new ProxyPacer([], { ...clock, gapMs: 1 })
    expect(
      await fetchGalleryPage('anime', 77, { send, pacer: empty, cacheDir: dir })
    ).toEqual({ status: 'failed', reason: 'proxy pool exhausted' })

    const dead = new ProxyPacer(['http://a:1'], { ...clock, gapMs: 1 })
    for (let i = 0; i < 3; i++) {
      const p = (await dead.acquire()) as string
      dead.report(p, 'blocked')
      clock.advance(3_600_000)
    }
    const out = await fetchGalleryPage('anime', 78, {
      send,
      pacer: dead,
      cacheDir: dir,
    })
    expect(out.status).toBe('failed')
    expect(sent).toBe(0)
  })

  test('407 retires the proxy like a block and retries elsewhere', async () => {
    const { deps, calls } = setup([
      { status: 407 },
      { status: 200, text: PAGE },
    ])
    expect((await fetchGalleryPage('anime', 5, deps)).status).toBe('ok')
    expect(calls[0]?.proxy).not.toBe(calls[1]?.proxy)
  })

  test('a 200 that is not a MAL page is treated as a fault, not data', async () => {
    const { deps } = setup([{ status: 200, text: '<html>blocked</html>' }])
    const out = await fetchGalleryPage('anime', 2, deps)
    expect(out.status).toBe('failed')
  })
})
