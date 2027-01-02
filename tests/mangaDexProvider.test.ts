import { describe, expect, test } from 'bun:test'
import { MANGADEX_USER_AGENT } from '../src/libs/manga-providers/constants.js'
import { MangaDexProvider } from '../src/libs/manga-providers/mangadex-provider.js'
import {
  createMockFetch,
  readFixture,
  readJsonFixture,
} from './fixtures/manga-shared/mock-fetch.js'

const DIR = 'manga-mangadex'
const CHAPTER_ID = '8ea8b785-4ef9-4938-ae79-f43fafff969c'
const SERIES_ID = 'a77742b1-befd-49a4-bff5-1ad4e6b0ef7b'
const lookup = { malId: 116778, titles: ['Chainsaw Man'] }

const searchRoute = {
  match: '/manga?title=',
  reply: readFixture(DIR, 'search-chainsaw.json'),
}

describe('MangaDexProvider.search', () => {
  test('matches by MAL link and sends the honest user agent', async () => {
    const { fetchImpl, calls } = createMockFetch([searchRoute])
    const provider = new MangaDexProvider({ fetchImpl })
    const series = await provider.search({ ...lookup, titles: ['Whatever'] })
    expect(series).toMatchObject({ ref: SERIES_ID, title: 'Chainsaw Man' })
    expect(calls[0]?.headers['user-agent']).toBe(MANGADEX_USER_AGENT)
    expect(calls[0]?.url).toContain('contentRating%5B%5D=safe')
    expect(calls[0]?.url).toContain('contentRating%5B%5D=suggestive')
    expect(calls[0]?.url).toContain('contentRating%5B%5D=erotica')
    expect(calls[0]?.url).toContain('order%5Brelevance%5D=desc')
  })

  test('matches by AniList link when MAL link is absent', async () => {
    const { fetchImpl } = createMockFetch([
      {
        match: '/manga?title=',
        reply: {
          data: [
            {
              id: SERIES_ID,
              attributes: {
                title: { en: 'Different Title' },
                altTitles: [],
                links: { al: '105778' },
                availableTranslatedLanguages: ['en', 'es'],
              },
            },
          ],
        },
      },
    ])
    const provider = new MangaDexProvider({ fetchImpl })
    const series = await provider.search({
      malId: 999999,
      anilistId: 105778,
      titles: ['Chainsaw Man'],
    })
    expect(series).toMatchObject({ ref: SERIES_ID })
  })

  test('uses mangadexId crosswalk directly and aligns pornographic rating with isAdult', async () => {
    const direct = createMockFetch([
      {
        match: `/manga/${SERIES_ID}`,
        reply: {
          data: {
            id: SERIES_ID,
            attributes: {
              title: { en: 'Chainsaw Man' },
              altTitles: [],
              availableTranslatedLanguages: ['en', 'es'],
            },
          },
        },
      },
    ])
    const directProvider = new MangaDexProvider({ fetchImpl: direct.fetchImpl })
    const hit = await directProvider.search({
      malId: 116778,
      mangadexId: SERIES_ID,
      titles: ['Chainsaw Man'],
    })
    expect(hit).toEqual({
      ref: SERIES_ID,
      title: 'Chainsaw Man',
      availableLanguages: ['en', 'es'],
    })
    expect(direct.calls).toHaveLength(1)
    expect(direct.calls[0]?.url).toContain(`/manga/${SERIES_ID}`)

    const adult = createMockFetch([searchRoute])
    const adultProvider = new MangaDexProvider({ fetchImpl: adult.fetchImpl })
    await adultProvider.search({
      malId: 1,
      isAdult: true,
      titles: ['Chainsaw Man'],
    })
    expect(adult.calls[0]?.url).toContain('contentRating%5B%5D=pornographic')

    const safe = createMockFetch([searchRoute])
    const safeProvider = new MangaDexProvider({ fetchImpl: safe.fetchImpl })
    await safeProvider.search({
      malId: 1,
      isAdult: false,
      titles: ['Chainsaw Man'],
    })
    expect(safe.calls[0]?.url).not.toContain('contentRating%5B%5D=pornographic')
  })

  test('falls back to the exact title and skips colored/doujin variants', async () => {
    const { fetchImpl } = createMockFetch([searchRoute])
    const provider = new MangaDexProvider({ fetchImpl })
    const series = await provider.search({ malId: 1, titles: ['Chainsaw Man'] })
    expect(series?.ref).toBe(SERIES_ID)
  })

  test('returns undefined, never throws, on HTTP failure or bad JSON', async () => {
    for (const reply of [
      () => new Response('x', { status: 503 }),
      'not json',
    ]) {
      const { fetchImpl } = createMockFetch([{ match: '/manga', reply }])
      const provider = new MangaDexProvider({ fetchImpl })
      expect(await provider.search(lookup)).toBeUndefined()
    }
  })
})

describe('MangaDexProvider.listChapters', () => {
  const series = { ref: SERIES_ID, title: 'Chainsaw Man' }

  test('requests hosted chapters per language and maps the rows', async () => {
    const { fetchImpl, calls } = createMockFetch([
      { match: '/feed?', reply: readFixture(DIR, 'feed-es-page.json') },
    ])
    const provider = new MangaDexProvider({ fetchImpl })
    const chapters = await provider.listChapters(series, ['es', 'es-419'])

    const query = new URL(calls[0]?.url ?? '').searchParams
    expect(query.get('includeExternalUrl')).toBe('0')
    expect(query.get('includeEmptyPages')).toBe('0')
    expect(query.get('limit')).toBe('100')
    expect(query.getAll('translatedLanguage[]')).toEqual(['es', 'es-la'])
    expect(chapters[0]).toMatchObject({
      language: 'es',
      number: '1',
      ref: CHAPTER_ID,
      pageCount: 55,
      title: 'Un perro y una motosierra',
      external: false,
    })
  })

  test('maps es-la to es-419 and exposes the scanlation group', async () => {
    const feed = readJsonFixture<{
      total: number
      data: { attributes: { translatedLanguage: string } }[]
    }>(DIR, 'feed-ptbr-group.json')
    feed.total = feed.data.length
    for (const row of feed.data) row.attributes.translatedLanguage = 'es-la'
    const { fetchImpl } = createMockFetch([{ match: '/feed?', reply: feed }])
    const chapters = await new MangaDexProvider({ fetchImpl }).listChapters(
      series,
      ['es-419']
    )
    expect(chapters.map((c) => c.language)).toEqual(['es-419', 'es-419'])
    expect(chapters[0]?.groupName).toBe('Eleven Scanlator ')
  })

  test('pages through the feed with offsets until total is covered', async () => {
    const page = readJsonFixture<{ total: number }>(DIR, 'feed-es-page.json')
    page.total = 250
    const { fetchImpl, calls } = createMockFetch([
      { match: '/feed?', reply: page },
    ])
    await new MangaDexProvider({ fetchImpl }).listChapters(series, ['es'])
    const offsets = calls
      .map((call) => new URL(call.url).searchParams.get('offset'))
      .sort()
    expect(offsets).toEqual(['0', '100', '200'])
  })

  test('marks external chapters and skips unnumbered ones', async () => {
    const feed = readJsonFixture<{
      total: number
      data: { attributes: Record<string, unknown> }[]
    }>(DIR, 'feed-es-page.json')
    feed.total = feed.data.length
    feed.data[0]!.attributes.externalUrl = 'https://mangaplus.shueisha.co.jp/x'
    feed.data[1]!.attributes.chapter = null
    const { fetchImpl } = createMockFetch([{ match: '/feed?', reply: feed }])
    const chapters = await new MangaDexProvider({ fetchImpl }).listChapters(
      series,
      ['es']
    )
    expect(chapters).toHaveLength(1)
    expect(chapters[0]?.external).toBe(true)
  })

  test('returns [] on failure, never throws', async () => {
    const { fetchImpl } = createMockFetch([])
    const provider = new MangaDexProvider({ fetchImpl })
    expect(await provider.listChapters(series, ['es'])).toEqual([])
    expect(
      await provider.listChapters({ ref: 'bad id', title: '' }, ['es'])
    ).toEqual([])
  })
})

describe('MangaDexProvider.getPages', () => {
  const atHome = {
    match: '/at-home/server/',
    reply: readFixture(DIR, 'at-home.json'),
  }

  test('builds data URLs from the at-home node', async () => {
    const { fetchImpl } = createMockFetch([atHome])
    const result = await new MangaDexProvider({ fetchImpl }).getPages(
      CHAPTER_ID
    )
    expect(result?.pages).toHaveLength(3)
    expect(result?.pages[0]?.url).toBe(
      'https://cmdxd98sb0x3yprd.mangadex.network/data/24eb1e038ef56bdf2649bfef78577b41/1-61fc13704c07f0d86b103d398897a8d911362fd5c892510d51a6fc7ed42238fb.png'
    )
  })

  test('spends the 40/min at-home budget then answers undefined without a request', async () => {
    let now = 0
    const { fetchImpl, calls } = createMockFetch([atHome])
    const provider = new MangaDexProvider({
      fetchImpl,
      atHomePerMinute: 2,
      now: () => now,
    })
    expect((await provider.getPages(CHAPTER_ID))?.pages).toHaveLength(3)
    expect((await provider.getPages(CHAPTER_ID))?.pages).toHaveLength(3)
    expect(await provider.getPages(CHAPTER_ID)).toBeUndefined()
    expect(calls).toHaveLength(2)
    now = 60_000
    expect((await provider.getPages(CHAPTER_ID))?.pages).toHaveLength(3)
  })

  test('rejects a non-uuid ref and survives failures', async () => {
    const { fetchImpl, calls } = createMockFetch([])
    const provider = new MangaDexProvider({ fetchImpl })
    expect(await provider.getPages('../../etc')).toBeUndefined()
    expect(calls).toHaveLength(0)
    expect(await provider.getPages(CHAPTER_ID)).toBeUndefined()
  })
})
