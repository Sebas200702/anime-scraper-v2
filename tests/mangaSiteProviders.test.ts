import { describe, expect, test } from 'bun:test'
import { InMangaProvider } from '../src/libs/manga-providers/inmanga-provider.js'
import { createMemoryStore } from '../src/libs/manga-providers/kv-store.js'
import { MangaFlixProvider } from '../src/libs/manga-providers/mangaflix-provider.js'
import { MangaKatanaProvider } from '../src/libs/manga-providers/mangakatana-provider.js'
import { MangaPillProvider } from '../src/libs/manga-providers/mangapill-provider.js'
import {
  SiteClient,
  isSourceEnabled,
} from '../src/libs/manga-providers/site-client.js'
import {
  type MockRoute,
  createMockFetch,
  readFixture,
} from './fixtures/manga-shared/mock-fetch.js'

const DIR = 'manga-sites'
const fx = (name: string) => readFixture(DIR, name)
const fast = { intervalMs: 0 }
const berserk = { malId: 2, titles: ['Berserk'] }

describe('MangaKatana', () => {
  const routes: MockRoute[] = [
    { match: 'mangakatana.com/?search=', reply: fx('katana-search.html') },
    { match: '/manga/berserk.1087/c386', reply: fx('katana-chapter.html') },
    { match: '/manga/berserk.1087', reply: fx('katana-series.html') },
  ]
  test('search is exact, chapters are numbered, pages carry Referer', async () => {
    const { fetchImpl, calls } = createMockFetch(routes)
    const provider = new MangaKatanaProvider({ fetchImpl, ...fast })
    expect(provider.languages).toEqual(['en'])
    const series = await provider.search(berserk)
    expect(series).toEqual({ ref: '/manga/berserk.1087', title: 'Berserk' })
    expect(new URL(calls[0]?.url ?? '').searchParams.get('search_by')).toBe(
      'book_name'
    )
    const chapters = await provider.listChapters(series!, ['en'])
    expect(chapters).toEqual([
      {
        language: 'en',
        number: '386',
        ref: '/manga/berserk.1087/c386',
        title: 'Can you seize the wandering bird?',
      },
      {
        language: 'en',
        number: '0.1',
        ref: '/manga/berserk.1087/c0.1',
        title: 'The Black Swordsman',
      },
    ])
    const pages = await provider.getPages('/manga/berserk.1087/c386')
    expect(pages?.pages.map((p) => p.url)).toEqual([
      'https://i1.mangakatana.com/token/aaa/0.jpg',
      'https://i1.mangakatana.com/token/bbb/1.jpg',
    ])
    expect(pages?.headers).toEqual({ Referer: 'https://mangakatana.com/' })
    expect(
      await provider.search({ malId: 1, titles: ['Bers'] })
    ).toBeUndefined()
    expect(await provider.getPages('/etc/passwd')).toBeUndefined()
  })
})

describe('MangaPill', () => {
  const routes: MockRoute[] = [
    { match: '/search?q=', reply: fx('pill-search.html') },
    { match: '/manga/1/berserk', reply: fx('pill-series.html') },
    {
      match: '/chapters/1-10001000/berserk-chapter-1',
      reply: fx('pill-chapter.html'),
    },
  ]
  test('numbers come from the slug and images need the Referer', async () => {
    const { fetchImpl } = createMockFetch(routes)
    const provider = new MangaPillProvider({ fetchImpl, ...fast })
    const series = await provider.search(berserk)
    expect(series).toEqual({ ref: '/manga/1/berserk', title: 'Berserk' })
    const chapters = await provider.listChapters(series!, ['en'])
    expect(chapters.map((c) => [c.number, c.ref])).toEqual([
      ['386', '/chapters/1-20386000/berserk-chapter-386'],
      ['1', '/chapters/1-10001000/berserk-chapter-1'],
      ['1.5', '/chapters/1-10001500/berserk-chapter-1.5'],
    ])
    const pages = await provider.getPages(
      '/chapters/1-10001000/berserk-chapter-1'
    )
    expect(pages?.pages).toHaveLength(2)
    expect(pages?.headers).toEqual({ Referer: 'https://mangapill.com/' })
  })
})

describe('InManga', () => {
  const manga = '5cc13fca-2e10-41e7-bbca-d70353d6a55a'
  const chapter = 'a8a8c566-dec6-44a6-8edb-cc6454d68fb8'
  const routes: MockRoute[] = [
    {
      match: '/manga/getMangasConsultResult',
      reply: fx('inmanga-search.html'),
    },
    { match: '/chapter/getall', reply: fx('inmanga-chapters.json') },
    { match: '/chapter/chapterIndexControls', reply: fx('inmanga-pages.html') },
  ]
  test('es search by POST, JSON chapters, CDN page urls', async () => {
    const { fetchImpl, calls } = createMockFetch(routes)
    const provider = new InMangaProvider({ fetchImpl, ...fast })
    expect(provider.languages).toEqual(['es'])
    const series = await provider.search({ malId: 2, titles: ['Berserk'] })
    expect(series).toEqual({ ref: manga, title: 'Berserk' })
    expect(calls[0]?.url).toContain('/manga/getMangasConsultResult')
    const chapters = await provider.listChapters(series!, ['es'])
    expect(chapters).toEqual([
      {
        language: 'es',
        number: '345',
        ref: `${manga}:${chapter}`,
        pageCount: 19,
      },
      {
        language: 'es',
        number: '100.5',
        ref: `${manga}:b8a8c566-dec6-44a6-8edb-cc6454d68fb8`,
        pageCount: 22,
      },
    ])
    expect(await provider.listChapters(series!, ['en'])).toEqual([])
    const pages = await provider.getPages(`${manga}:${chapter}`)
    expect(pages?.pages.map((p) => p.url.split('/').pop())).toEqual([
      'fea77eee-0659-4ae7-84d1-8569bfd85c22.jpg',
      '8a19fb2a-9418-439d-8fdf-d1f3874cd2be.jpg',
      '8dda06c8-553c-4b66-a928-8fdc8420795a.jpg',
    ])
    expect(pages?.pages[0]?.url).toStartWith(
      `https://cdn1.intomanga.com/i/m/${manga}/c/${chapter}/o/`
    )
    expect(await provider.getPages('nope')).toBeUndefined()
  })
})

describe('MangaFlix', () => {
  const id = '6513a5c4d0e2acdd1e1ab741'
  const routes: MockRoute[] = [
    { match: '/v1/search/mangas', reply: readFixture(DIR, 'flix-search.json') },
    { match: `/v1/mangas/${id}`, reply: readFixture(DIR, 'flix-manga.json') },
    { match: '/v1/chapters/', reply: readFixture(DIR, 'flix-chapter.json') },
  ]
  test('pt-BR API flow keeps only complete numbered chapters', async () => {
    const { fetchImpl } = createMockFetch(routes)
    const provider = new MangaFlixProvider({ fetchImpl, ...fast })
    expect(provider.languages).toEqual(['pt-BR'])
    const series = await provider.search({ malId: 9, titles: ['Martial Peak'] })
    expect(series).toEqual({ ref: id, title: 'Martial Peak' })
    const chapters = await provider.listChapters(series!, ['pt-BR'])
    expect(chapters.map((c) => [c.number, c.title, c.pageCount])).toEqual([
      ['3862', undefined, 6],
      ['3861.5', 'Intro', 4],
    ])
    const pages = await provider.getPages('694b5bf53259d7d2871b5650')
    expect(pages?.pages.map((p) => p.url)).toEqual([
      'https://static.example.test/up/chap/a/full.webp',
      'https://static.example.test/up/chap/b/full.webp',
    ])
    expect(pages?.headers).toEqual({ Referer: 'https://mangaflix.net/' })
  })
})

describe('shared safety: never throw, breaker, 429, kill switch', () => {
  test('blocked or empty responses return empty results', async () => {
    const challenge = createMockFetch([
      { match: '', reply: '<html>Just a moment...</html>' },
    ])
    const down = createMockFetch([])
    for (const fetchImpl of [challenge.fetchImpl, down.fetchImpl]) {
      const providers = [
        new MangaKatanaProvider({ fetchImpl, ...fast }),
        new MangaPillProvider({ fetchImpl, ...fast }),
        new InMangaProvider({ fetchImpl, ...fast }),
        new MangaFlixProvider({ fetchImpl, ...fast }),
      ]
      for (const provider of providers) {
        expect(await provider.search(berserk)).toBeUndefined()
        expect(await provider.getPages('x')).toBeUndefined()
      }
    }
  })

  test('breaker opens after 5 server failures; 429 pauses without retry', async () => {
    const failing = createMockFetch([
      { match: '', reply: () => new Response('x', { status: 503 }) },
    ])
    const client = new SiteClient({
      id: 't',
      fetchImpl: failing.fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    for (let i = 0; i < 8; i += 1)
      await client.text('https://a.test/x').catch(() => undefined)
    expect(failing.calls).toHaveLength(5)

    const limited = createMockFetch([
      {
        match: '',
        reply: () =>
          new Response('', { status: 429, headers: { 'retry-after': '120' } }),
      },
    ])
    const store = createMemoryStore()
    const a = new SiteClient({
      id: 't2',
      fetchImpl: limited.fetchImpl,
      store,
      intervalMs: 0,
    })
    const b = new SiteClient({
      id: 't2',
      fetchImpl: limited.fetchImpl,
      store,
      intervalMs: 0,
    })
    await a.text('https://a.test/x').catch(() => undefined)
    await b.text('https://a.test/y').catch(() => undefined)
    expect(limited.calls).toHaveLength(1)
  })

  test('kill switches disable each provider', async () => {
    const { fetchImpl, calls } = createMockFetch([])
    const all = [
      new MangaKatanaProvider({ fetchImpl, enabled: false }),
      new MangaPillProvider({ fetchImpl, enabled: false }),
      new InMangaProvider({ fetchImpl, enabled: false }),
      new MangaFlixProvider({ fetchImpl, enabled: false }),
    ]
    for (const provider of all) {
      expect(provider.languages).toEqual([])
      expect(await provider.search(berserk)).toBeUndefined()
    }
    expect(calls).toHaveLength(0)
    expect(isSourceEnabled('MANGAPILL', {})).toBe(true)
    expect(
      isSourceEnabled('MANGAPILL', { MANGA_MANGAPILL_ENABLED: 'off' })
    ).toBe(false)
    expect(isSourceEnabled('INMANGA', { MANGA_INMANGA_ENABLED: '0' })).toBe(
      false
    )
  })
})
