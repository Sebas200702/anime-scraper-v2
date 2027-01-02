import { describe, expect, test } from 'bun:test'
import { canonicalizeLanguage } from '../src/libs/languages/canonical.js'
import {
  MANGA_PROVIDER_CHAIN,
  SUPPORTED_MANGA_LANGUAGES,
} from '../src/libs/manga-providers/constants.js'
import {
  createMemoryStore,
  withFallback,
} from '../src/libs/manga-providers/kv-store.js'
import { parseRetryAfter } from '../src/libs/manga-providers/mangadex-client.js'
import {
  MangaDexGuard,
  isMangaDexEnabled,
} from '../src/libs/manga-providers/mangadex-guard.js'
import { TO_MANGADEX } from '../src/libs/manga-providers/mangadex-languages.js'
import { MangaDexProvider } from '../src/libs/manga-providers/mangadex-provider.js'
import {
  createMockFetch,
  readFixture,
} from './fixtures/manga-shared/mock-fetch.js'

const DIR = 'manga-mangadex'
const SERIES = '801513ba-a712-498c-8f57-cae55b38cc92'
const series = { ref: SERIES, title: 'Berserk' }
const noSleep = async () => undefined
const feed = { match: '/feed?', reply: readFixture(DIR, 'feed-ru-ko.json') }

describe('language expansion', () => {
  test('every mapped code canonicalizes to itself and is supported + ranked', () => {
    for (const canonical of Object.keys(TO_MANGADEX)) {
      expect(canonicalizeLanguage(canonical)?.code).toBe(canonical)
      expect(SUPPORTED_MANGA_LANGUAGES).toContain(canonical as never)
      expect(MANGA_PROVIDER_CHAIN[canonical]?.[0]).toBeDefined()
    }
    expect(TO_MANGADEX['zh-Hant']).toBe('zh-hk')
    expect(MANGA_PROVIDER_CHAIN.ja).toEqual([
      'mangadex',
      'syosetu',
      'kakuyomu',
    ])
    expect(MANGA_PROVIDER_CHAIN.de).toEqual(['mangadex'])
  })

  test('search exposes the canonical available languages', async () => {
    const { fetchImpl } = createMockFetch([
      {
        match: '/manga?title=',
        reply: readFixture(DIR, 'search-multilang.json'),
      },
    ])
    const found = await new MangaDexProvider({ fetchImpl }).search({
      malId: 2,
      titles: ['x'],
    })
    expect(found?.availableLanguages).toEqual([
      'fr',
      'pt-BR',
      'es-419',
      'ru',
      'zh-Hant',
      'zh-Hans',
      'ko',
      'ja',
      'en',
    ])
  })

  test('listChapters only asks for languages the series has', async () => {
    const { fetchImpl, calls } = createMockFetch([feed])
    const provider = new MangaDexProvider({ fetchImpl })
    const rows = await provider.listChapters(
      { ...series, availableLanguages: ['ru', 'zh-Hant'] },
      ['ru', 'zh-Hant', 'de', 'ja']
    )
    const query = new URL(calls[0]?.url ?? '').searchParams
    expect(query.getAll('translatedLanguage[]')).toEqual(['ru', 'zh-hk'])
    expect(rows.map((r) => r.language)).toEqual(['ru', 'ru', 'zh-Hant'])
  })
})

describe('feed cache', () => {
  test('second call is served from the cache per language', async () => {
    const store = createMemoryStore()
    const first = createMockFetch([feed])
    await new MangaDexProvider({
      fetchImpl: first.fetchImpl,
      store,
    }).listChapters(series, ['ru', 'zh-Hant'])
    expect(first.calls).toHaveLength(1)

    const second = createMockFetch([feed])
    const provider = new MangaDexProvider({
      fetchImpl: second.fetchImpl,
      store,
    })
    const rows = await provider.listChapters(series, ['ru', 'zh-Hant'])
    expect(second.calls).toHaveLength(0)
    expect(rows).toHaveLength(3)

    // A new language only fetches the missing one.
    await provider.listChapters(series, ['ru', 'ko'])
    const query = new URL(second.calls[0]?.url ?? '').searchParams
    expect(query.getAll('translatedLanguage[]')).toEqual(['ko'])
  })

  test('empty results are cached too', async () => {
    const store = createMemoryStore()
    const empty = createMockFetch([
      { match: '/feed?', reply: { total: 0, data: [] } },
    ])
    const provider = new MangaDexProvider({ fetchImpl: empty.fetchImpl, store })
    expect(await provider.listChapters(series, ['ko'])).toEqual([])
    expect(await provider.listChapters(series, ['ko'])).toEqual([])
    expect(empty.calls).toHaveLength(1)
  })

  test('a failing store falls back to memory without throwing', async () => {
    const broken = {
      get: async () => {
        throw new Error('down')
      },
      set: async () => {
        throw new Error('down')
      },
      increment: async () => {
        throw new Error('down')
      },
    }
    const store = withFallback(broken, createMemoryStore())
    const { fetchImpl } = createMockFetch([feed])
    const rows = await new MangaDexProvider({ fetchImpl, store }).listChapters(
      series,
      ['ru']
    )
    expect(rows.length).toBeGreaterThan(0)
  })
})

describe('guard: limiter, 429, breaker, kill switch', () => {
  test('API limiter allows 5 per second then waits for the next window', async () => {
    let now = 10_000
    const sleeps: number[] = []
    const guard = new MangaDexGuard({
      now: () => now,
      sleep: async (ms) => {
        sleeps.push(ms)
        now += ms
      },
    })
    for (let i = 0; i < 5; i += 1)
      expect(await guard.acquireApiSlot()).toBe(true)
    expect(await guard.acquireApiSlot()).toBe(true)
    expect(sleeps).toHaveLength(1)
  })

  test('limiter gives up instead of spinning when the clock is frozen', async () => {
    const guard = new MangaDexGuard({
      now: () => 5_000,
      sleep: noSleep,
      apiPerSecond: 1,
    })
    expect(await guard.acquireApiSlot()).toBe(true)
    expect(await guard.acquireApiSlot()).toBe(false)
  })

  test('state is shared through the store between instances', async () => {
    const store = createMemoryStore()
    const a = new MangaDexGuard({ store, now: () => 0, atHomePerMinute: 1 })
    const b = new MangaDexGuard({ store, now: () => 0, atHomePerMinute: 1 })
    expect(await a.takeAtHome()).toBe(true)
    expect(await b.takeAtHome()).toBe(false)
  })

  test('429 with a long Retry-After pauses everyone and is not retried', async () => {
    const store = createMemoryStore()
    const limited = createMockFetch([
      {
        match: '/feed?',
        reply: () =>
          new Response('', { status: 429, headers: { 'retry-after': '120' } }),
      },
    ])
    const provider = new MangaDexProvider({
      fetchImpl: limited.fetchImpl,
      store,
      sleep: noSleep,
    })
    expect(await provider.listChapters(series, ['ru'])).toEqual([])
    expect(limited.calls).toHaveLength(1)
    // Another instance on the same store fails fast without any request.
    const other = createMockFetch([feed])
    const sibling = new MangaDexProvider({
      fetchImpl: other.fetchImpl,
      store,
      sleep: noSleep,
    })
    expect(await sibling.listChapters(series, ['ko'])).toEqual([])
    expect(other.calls).toHaveLength(0)
  })

  test('a short Retry-After is honored with exactly one retry', async () => {
    let hits = 0
    const { fetchImpl, calls } = createMockFetch([
      {
        match: '/feed?',
        reply: () => {
          hits += 1
          return hits === 1
            ? new Response('', { status: 429, headers: { 'retry-after': '1' } })
            : new Response(readFixture(DIR, 'feed-ru-ko.json'))
        },
      },
    ])
    const rows = await new MangaDexProvider({
      fetchImpl,
      sleep: noSleep,
    }).listChapters(series, ['ru'])
    expect(calls).toHaveLength(2)
    expect(rows.length).toBeGreaterThan(0)
    expect(parseRetryAfter(null)).toBe(60)
    expect(parseRetryAfter('9999')).toBe(300)
  })

  test('breaker opens after repeated server failures', async () => {
    const down = createMockFetch([
      { match: '/manga', reply: () => new Response('x', { status: 503 }) },
    ])
    const provider = new MangaDexProvider({
      fetchImpl: down.fetchImpl,
      sleep: noSleep,
    })
    for (let i = 0; i < 8; i += 1)
      await provider.search({ malId: 1, titles: ['x'] })
    expect(down.calls).toHaveLength(5)
  })

  test('kill switch makes the provider inert', async () => {
    const { fetchImpl, calls } = createMockFetch([feed])
    const provider = new MangaDexProvider({ fetchImpl, enabled: false })
    expect(provider.languages).toEqual([])
    expect(await provider.search({ malId: 1, titles: ['x'] })).toBeUndefined()
    expect(await provider.listChapters(series, ['ru'])).toEqual([])
    expect(await provider.getPages(SERIES)).toBeUndefined()
    expect(calls).toHaveLength(0)
    expect(isMangaDexEnabled({})).toBe(true)
    expect(isMangaDexEnabled({ MANGA_MANGADEX_ENABLED: 'off' })).toBe(false)
  })
})
