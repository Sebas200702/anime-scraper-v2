import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import {
  WARP_PROXY_URL,
  createProviderFetch,
} from '../src/libs/video-providers/provider-proxy.js'
import {
  DEFAULT_PROVIDER_ROUTES,
  createRoutedFetch,
  createWebshareFetch,
  getProviderRoute,
  loadWebshareProxies,
  resetProviderRoutesForTests,
  resolveProviderRoutes,
} from '../src/libs/video-providers/provider-routes.js'
import { isTokoConfigured } from '../src/libs/video-providers/tatakai-provider.js'

afterEach(() => resetProviderRoutesForTests())

describe('route resolution', () => {
  test('defaults', () => {
    for (const id of ['jkanime', 'animegratis', 'animegratis-es']) {
      expect(getProviderRoute(id, {})).toBe('webshare')
    }
    for (const id of ['latanime', 'latanime-es']) {
      expect(getProviderRoute(id, {})).toBe('direct')
    }
    for (const id of ['miruro', 'tioanime', 'unknown-provider']) {
      expect(getProviderRoute(id, {})).toBe('warp')
    }
    expect(Object.values(DEFAULT_PROVIDER_ROUTES)).not.toContain('warp')
  })

  test('env override is merged over defaults', () => {
    const env = {
      PROVIDER_EGRESS_ROUTES: 'latanime=warp, jkanime=direct tioanime=webshare',
    }
    expect(getProviderRoute('latanime', env)).toBe('warp')
    expect(getProviderRoute('jkanime', env)).toBe('direct')
    expect(getProviderRoute('tioanime', env)).toBe('webshare')
    expect(getProviderRoute('latanime-es', env)).toBe('direct')
  })

  test('invalid values are ignored with a warning', () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {})
    const routes = resolveProviderRoutes({
      PROVIDER_EGRESS_ROUTES:
        'latanime=socks,bogus,miruro=direct=x,jkanime=warp',
    })
    expect(routes.latanime).toBe('direct')
    expect(routes.miruro).toBeUndefined()
    expect(routes.jkanime).toBe('warp')
    expect(warn).toHaveBeenCalledTimes(3)
    warn.mockRestore()
  })
})

describe('createRoutedFetch', () => {
  const realFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  test('direct route sends no proxy', async () => {
    let seen: RequestInit | undefined
    globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
      seen = init
      return new Response('ok')
    }) as unknown as typeof fetch
    const fetcher = createRoutedFetch('latanime', {
      NODE_ENV: 'production',
    })
    await fetcher('https://example.test/', {})
    expect(seen).toEqual({})
    expect('proxy' in (seen ?? {})).toBe(false)
  })

  test('warp providers keep the proxied, fail-closed path', () => {
    const prod = createRoutedFetch('miruro', { NODE_ENV: 'production' })
    expect(prod).not.toBe(globalThis.fetch)
    expect(getProviderRoute('miruro', {})).toBe('warp')
    const dev = createRoutedFetch('miruro', {})
    expect(dev).toBe(globalThis.fetch)
    expect(createProviderFetch(WARP_PROXY_URL)).not.toBe(globalThis.fetch)
  })

  test('a direct override never leaks to unmapped providers', async () => {
    const seen: unknown[] = []
    globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
      seen.push((init as { proxy?: string } | undefined)?.proxy)
      return new Response('ok')
    }) as unknown as typeof fetch
    const env = {
      NODE_ENV: 'production',
      PROVIDER_EGRESS_ROUTES: 'latanime=direct',
    }
    await createRoutedFetch('tioanime', env)('https://example.test/')
    expect(seen).toEqual([WARP_PROXY_URL])
  })
})

describe('webshare route', () => {
  const proxies: string[] = [
    'http://u:p@1.1.1.1:1',
    'http://u:p@2.2.2.2:2',
    'http://u:p@3.3.3.3:3',
  ]

  const scripted = (responses: Array<Response | Error>) => {
    const used: string[] = []
    const fetchImpl = (async (_input: unknown, init?: RequestInit) => {
      used.push((init as { proxy?: string }).proxy ?? '')
      const next = responses.shift() ?? new Response('ok')
      if (next instanceof Error) throw next
      return next
    }) as unknown as typeof fetch
    return { used, fetchImpl }
  }

  test('rotates to a different entry on a blocked response', async () => {
    const { used, fetchImpl } = scripted([
      new Response('Just a moment...', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
      new Response('nope', { status: 407 }),
      new Response('fine'),
    ])
    const f = createWebshareFetch({ proxies: () => proxies, fetchImpl })
    const res = await f('https://example.test/')
    expect(await res.text()).toBe('fine')
    expect(used).toHaveLength(3)
    expect(new Set(used).size).toBe(3)
  })

  test('retries on network error and stops at the attempt bound', async () => {
    const { used, fetchImpl } = scripted([
      new Error('ECONNRESET'),
      new Response('x', { status: 403 }),
      new Response('y', { status: 403 }),
      new Response('never'),
    ])
    const f = createWebshareFetch({ proxies: () => proxies, fetchImpl })
    const res = await f('https://example.test/')
    expect(res.status).toBe(403)
    expect(used).toHaveLength(3)
  })

  test('throws the last network error when every attempt fails', async () => {
    const { fetchImpl } = scripted([
      new Error('a'),
      new Error('b'),
      new Error('c'),
    ])
    const f = createWebshareFetch({ proxies: () => proxies, fetchImpl })
    await expect(f('https://example.test/')).rejects.toThrow('c')
  })

  test('fails closed with no list: never calls fetch, warns once', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {})
    const { used, fetchImpl } = scripted([])
    const f = createWebshareFetch({ proxies: () => [], fetchImpl })
    await expect(f('https://example.test/')).rejects.toThrow('refusing')
    await expect(f('https://example.test/')).rejects.toThrow('refusing')
    expect(used).toHaveLength(0)
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  test('aborts are not retried', async () => {
    const abort = new DOMException('timeout', 'TimeoutError')
    const { used, fetchImpl } = scripted([abort as unknown as Error])
    const f = createWebshareFetch({ proxies: () => proxies, fetchImpl })
    await expect(f('https://example.test/')).rejects.toBe(abort)
    expect(used).toHaveLength(1)
  })

  test('loads the list from env, then proxies.json', () => {
    expect(
      loadWebshareProxies(
        { EGRESS_FALLBACK_PROXIES: 'http://a:b@9.9.9.9:8080' },
        () => {
          throw new Error('unused')
        }
      )
    ).toEqual(['http://a:b@9.9.9.9:8080'])
    expect(
      loadWebshareProxies({}, () => JSON.stringify(['u:p@1.2.3.4:3129']))
    ).toEqual(['http://u:p@1.2.3.4:3129'])
    expect(
      loadWebshareProxies({}, () => {
        throw new Error('ENOENT')
      })
    ).toEqual([])
  })
})

describe('Tatakai registration', () => {
  test('only when TOKO_API_URL is set explicitly', () => {
    expect(isTokoConfigured({})).toBe(false)
    expect(isTokoConfigured({ TOKO_API_URL: '  ' })).toBe(false)
    expect(isTokoConfigured({ TOKO_API_URL: 'http://toko:8099' })).toBe(true)
  })
})

describe('regression probes', () => {
  const proxies: string[] = [
    'http://user:secretpass@1.1.1.1:1',
    'http://user:secretpass@2.2.2.2:2',
    'http://user:secretpass@3.3.3.3:3',
  ]
  const html = { 'content-type': 'text/html' }
  const make = (responses: Array<Response | Error>) => {
    const calls: Array<RequestInit | undefined> = []
    const fetchImpl = (async (_input: unknown, init?: RequestInit) => {
      calls.push(init)
      const next = responses.shift() ?? new Response('ok')
      if (next instanceof Error) throw next
      return next
    }) as unknown as typeof fetch
    return { calls, fetchImpl }
  }

  test('an unblocked html body is still fully readable', async () => {
    const page = `<html>${'a'.repeat(200_000)}</html>`
    const { fetchImpl } = make([new Response(page, { headers: html })])
    const f = createWebshareFetch({ proxies: () => proxies, fetchImpl })
    expect(await (await f('https://example.test/')).text()).toBe(page)
  })

  test('marker beyond 64 KB is not scanned', async () => {
    const page = `${'a'.repeat(70_000)} Just a moment`
    const { calls, fetchImpl } = make([new Response(page, { headers: html })])
    const f = createWebshareFetch({ proxies: () => proxies, fetchImpl })
    expect(await (await f('https://example.test/')).text()).toBe(page)
    expect(calls).toHaveLength(1)
  })

  test('an all-blocked response is still readable', async () => {
    const { fetchImpl } = make([
      new Response('b1', { status: 403 }),
      new Response('b2', { status: 403 }),
      new Response('b3', { status: 403 }),
    ])
    const f = createWebshareFetch({ proxies: () => proxies, fetchImpl })
    const res = await f('https://example.test/')
    expect(res.status).toBe(403)
    expect(await res.text()).toBe('b3')
  })

  test('a 200 "Just a moment" page moves to the next entry', async () => {
    const { calls, fetchImpl } = make([
      new Response('<title>Just a moment...</title>', { headers: html }),
      new Response('fine'),
    ])
    const f = createWebshareFetch({ proxies: () => proxies, fetchImpl })
    expect(await (await f('https://example.test/')).text()).toBe('fine')
    expect(calls).toHaveLength(2)
  })

  test('a pre-aborted signal makes one call and rethrows', async () => {
    const abort = new DOMException('aborted', 'AbortError')
    const { calls, fetchImpl } = make([abort as unknown as Error])
    const f = createWebshareFetch({ proxies: () => proxies, fetchImpl })
    const signal = AbortSignal.abort()
    await expect(f('https://example.test/', { signal })).rejects.toBe(abort)
    expect(calls).toHaveLength(1)
  })

  test('errors and logs never contain proxy credentials', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {})
    const { fetchImpl } = make([
      new Error('connect failed'),
      new Error('connect failed'),
      new Error('connect failed'),
    ])
    const f = createWebshareFetch({ proxies: () => proxies, fetchImpl })
    const error = await f('https://example.test/').catch((e: Error) => e)
    expect(String((error as Error).stack)).not.toContain('secretpass')
    const empty = createWebshareFetch({ proxies: () => [], fetchImpl })
    const refused = await empty('https://example.test/').catch((e: Error) => e)
    expect(String((refused as Error).message)).not.toContain('secretpass')
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secretpass')
    warn.mockRestore()
  })

  test('non-idempotent requests get a single attempt', async () => {
    const { calls, fetchImpl } = make([new Response('x', { status: 403 })])
    const f = createWebshareFetch({ proxies: () => proxies, fetchImpl })
    const res = await f('https://example.test/', {
      method: 'POST',
      body: 'a=1',
    })
    expect(res.status).toBe(403)
    expect(calls).toHaveLength(1)
  })

  test('prototype keys never resolve to a route', () => {
    const env = {
      PROVIDER_EGRESS_ROUTES: 'constructor=direct,__proto__=direct',
    }
    for (const id of [
      'constructor',
      '__proto__',
      'toString',
      'hasOwnProperty',
    ]) {
      expect(getProviderRoute(id, {})).toBe('warp')
    }
    expect(getProviderRoute('tioanime', env)).toBe('warp')
    expect(getProviderRoute('latanime', env)).toBe('direct')
  })

  test('empty PROVIDER_PROXY_URL in production still uses WARP', async () => {
    const real = globalThis.fetch
    const seen: unknown[] = []
    globalThis.fetch = (async (_i: unknown, init?: RequestInit) => {
      seen.push((init as { proxy?: string } | undefined)?.proxy)
      return new Response('ok')
    }) as unknown as typeof fetch
    try {
      await createRoutedFetch('tioanime', {
        NODE_ENV: 'production',
        PROVIDER_PROXY_URL: '',
      })('https://example.test/')
    } finally {
      globalThis.fetch = real
    }
    expect(seen).toEqual([WARP_PROXY_URL])
  })

  test('server registry: tatakai gated, dead providers removed', () => {
    const source = readFileSync(
      new URL('../src/server.ts', import.meta.url),
      'utf8'
    )
    expect(isTokoConfigured({})).toBe(false)
    expect(source).toMatch(/isTokoConfigured\(\)\s*\?/)
    for (const name of [
      'AllAnimeProvider',
      'AnimeFlvProvider',
      'HenaojaraSubLatProvider',
      'AnimeFenixProvider',
      'UtaNetLyricsProvider',
    ]) {
      expect(source).not.toMatch(new RegExp(`new ${name}\\(`))
    }
    expect(source).toMatch(/new JustAnimeProvider\(/)
  })
})

describe('webshare per-attempt timeout and cooldown', () => {
  const proxies: string[] = [
    'http://user:secretpass@1.1.1.1:1',
    'http://user:secretpass@2.2.2.2:2',
    'http://user:secretpass@3.3.3.3:3',
  ]

  /** Entries in `hanging` never answer until the request signal aborts. */
  const hangingFetch = (hanging: ReadonlySet<string>) => {
    const used: string[] = []
    const fetchImpl = (async (_input: unknown, init?: RequestInit) => {
      const proxy = (init as { proxy?: string }).proxy ?? ''
      used.push(proxy)
      if (!hanging.has(proxy)) return new Response('ok')
      return await new Promise<Response>((_, reject) => {
        const signal = init?.signal
        const fail = () =>
          reject(signal?.reason ?? new DOMException('aborted', 'AbortError'))
        if (signal?.aborted) fail()
        signal?.addEventListener('abort', fail)
      })
    }) as unknown as typeof fetch
    return { used, fetchImpl }
  }

  test('a hanging entry is abandoned after the attempt timeout and rotated', async () => {
    const { used, fetchImpl } = hangingFetch(new Set([proxies[0] as string]))
    const f = createWebshareFetch({
      proxies: () => proxies,
      fetchImpl,
      attemptTimeoutMs: 30,
      random: () => 0,
    })
    const started = Date.now()
    const res = await f('https://example.test/', {
      signal: AbortSignal.timeout(5_000),
    })
    expect(await res.text()).toBe('ok')
    expect(used).toEqual([proxies[0] as string, proxies[1] as string])
    expect(Date.now() - started).toBeLessThan(1_000)
  })

  test('a failed entry cools down: later requests skip it', async () => {
    const { used, fetchImpl } = hangingFetch(new Set([proxies[0] as string]))
    const f = createWebshareFetch({
      proxies: () => proxies,
      fetchImpl,
      attemptTimeoutMs: 30,
      random: () => 0,
    })
    await f('https://example.test/')
    used.length = 0
    for (let i = 0; i < 4; i++) await f('https://example.test/')
    expect(used).not.toContain(proxies[0] as string)
    expect(used).toHaveLength(4)
  })

  test('cooldown expires', async () => {
    let now = 0
    const { used, fetchImpl } = hangingFetch(new Set([proxies[0] as string]))
    const f = createWebshareFetch({
      proxies: () => proxies,
      fetchImpl,
      attemptTimeoutMs: 30,
      cooldownMs: 1_000,
      random: () => 0,
      now: () => now,
    })
    await f('https://example.test/')
    now = 5_000
    used.length = 0
    for (let i = 0; i < 3; i++) await f('https://example.test/')
    expect(used).toContain(proxies[0] as string)
  })

  test('requests start from different entries (round-robin)', async () => {
    const { used, fetchImpl } = hangingFetch(new Set())
    const f = createWebshareFetch({
      proxies: () => proxies,
      fetchImpl,
      random: () => 0,
    })
    for (let i = 0; i < 3; i++) await f('https://example.test/')
    expect(new Set(used).size).toBe(3)
  })

  test('all entries cooling still gets attempted (never starved)', async () => {
    const { used, fetchImpl } = hangingFetch(new Set(proxies))
    const f = createWebshareFetch({
      proxies: () => proxies,
      fetchImpl,
      attemptTimeoutMs: 20,
      random: () => 0,
    })
    await expect(f('https://example.test/')).rejects.toBeDefined()
    expect(used).toHaveLength(3)
    await expect(f('https://example.test/')).rejects.toBeDefined()
    expect(used).toHaveLength(6)
  })

  test('the caller abort is not retried and does not cool the entry', async () => {
    const hanging = new Set([proxies[0] as string])
    const { used, fetchImpl } = hangingFetch(hanging)
    const f = createWebshareFetch({
      proxies: () => proxies,
      fetchImpl,
      attemptTimeoutMs: 5_000,
      random: () => 0,
    })
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 20)
    await expect(
      f('https://example.test/', { signal: controller.signal })
    ).rejects.toBeDefined()
    expect(used).toEqual([proxies[0] as string])
    used.length = 0
    hanging.clear()
    await f('https://example.test/')
    expect(used[0]).toBe(proxies[0] as string)
  })

  test('the attempt timeout does not bound reading the body', async () => {
    const fetchImpl = (async () => {
      const body = new ReadableStream({
        start(controller) {
          setTimeout(() => {
            controller.enqueue(new TextEncoder().encode('late body'))
            controller.close()
          }, 80)
        },
      })
      return new Response(body)
    }) as unknown as typeof fetch
    const f = createWebshareFetch({
      proxies: () => proxies,
      fetchImpl,
      attemptTimeoutMs: 30,
    })
    expect(await (await f('https://example.test/')).text()).toBe('late body')
  })

  test('non-idempotent requests are not retried on timeout', async () => {
    const { used, fetchImpl } = hangingFetch(new Set(proxies))
    const f = createWebshareFetch({
      proxies: () => proxies,
      fetchImpl,
      attemptTimeoutMs: 20,
      random: () => 0,
    })
    await expect(
      f('https://example.test/', { method: 'POST', body: 'a=1' })
    ).rejects.toBeDefined()
    expect(used).toHaveLength(1)
  })

  test('timeouts never leak credentials', async () => {
    const { fetchImpl } = hangingFetch(new Set(proxies))
    const f = createWebshareFetch({
      proxies: () => proxies,
      fetchImpl,
      attemptTimeoutMs: 20,
    })
    const error = await f('https://example.test/').catch((e: Error) => e)
    expect(String((error as Error).stack)).not.toContain('secretpass')
  })

  test('no abort listener accumulates on a long-lived caller signal', async () => {
    const controller = new AbortController()
    let added = 0
    let removed = 0
    const add = controller.signal.addEventListener.bind(controller.signal)
    const remove = controller.signal.removeEventListener.bind(controller.signal)
    controller.signal.addEventListener = ((...args: unknown[]) => {
      added++
      return (add as (...a: unknown[]) => void)(...args)
    }) as typeof controller.signal.addEventListener
    controller.signal.removeEventListener = ((...args: unknown[]) => {
      removed++
      return (remove as (...a: unknown[]) => void)(...args)
    }) as typeof controller.signal.removeEventListener
    const { fetchImpl } = hangingFetch(new Set())
    const f = createWebshareFetch({ proxies: () => proxies, fetchImpl })
    for (let i = 0; i < 5; i++) {
      await (
        await f('https://example.test/', { signal: controller.signal })
      ).text()
    }
    expect(added - removed).toBeLessThanOrEqual(0)
  })

  test('a blocked response is returned when a later attempt times out', async () => {
    let call = 0
    const fetchImpl = (async (_input: unknown, init?: RequestInit) => {
      call++
      if (call === 1) return new Response('blocked-body', { status: 403 })
      return await new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(init.signal?.reason)
        )
      })
    }) as unknown as typeof fetch
    const f = createWebshareFetch({
      proxies: () => proxies,
      fetchImpl,
      attempts: 2,
      attemptTimeoutMs: 20,
      random: () => 0,
    })
    const res = await f('https://example.test/')
    expect(res.status).toBe(403)
    expect(await res.text()).toBe('blocked-body')
  })

  test('timeouts cool an entry only briefly; blocks and network errors fully', async () => {
    let now = 0
    const make = (failure: 'timeout' | 'network') => {
      const used: string[] = []
      const fetchImpl = (async (_input: unknown, init?: RequestInit) => {
        const proxy = (init as { proxy?: string }).proxy ?? ''
        used.push(proxy)
        if (proxy !== proxies[0]) return new Response('ok')
        if (failure === 'network') throw new Error('ECONNRESET')
        return await new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(init.signal?.reason)
          )
        })
      }) as unknown as typeof fetch
      const f = createWebshareFetch({
        proxies: () => proxies,
        fetchImpl,
        attemptTimeoutMs: 20,
        cooldownMs: 60_000,
        timeoutCooldownMs: 1_000,
        random: () => 0,
        now: () => now,
      })
      return { used, f }
    }
    for (const [failure, expectRetried] of [
      ['timeout', true],
      ['network', false],
    ] as const) {
      now = 0
      const { used, f } = make(failure)
      await f('https://example.test/')
      now = 5_000
      used.length = 0
      for (let i = 0; i < 3; i++) await f('https://example.test/')
      expect(used.includes(proxies[0] as string)).toBe(expectRetried)
    }
  })
})
