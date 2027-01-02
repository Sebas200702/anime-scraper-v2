import { describe, expect, test } from 'bun:test'
import { createMemoryStore } from '../src/libs/manga-providers/kv-store.js'
import { MangaLibProvider } from '../src/libs/manga-providers/mangalib-provider.js'
import { createMockFetch } from './fixtures/manga-shared/mock-fetch.js'

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
  })

const SEARCH_FIXTURE = {
  data: [
    {
      id: 7965,
      slug_url: '7965--chainsaw-man',
      name: 'Chainsaw Man',
      rus_name: 'Человек-бензопила',
      eng_name: 'Chainsaw Man',
      releaseDate: '2018-12-03',
    },
    {
      id: 9999,
      slug_url: '9999--chainsaw-man-colored',
      name: 'Chainsaw Man (Colored)',
      rus_name: 'Человек-бензопила (в цвете)',
      eng_name: 'Chainsaw Man (Colored)',
    },
  ],
}

const CHAPTERS_FIXTURE = {
  data: [
    {
      id: 223269,
      volume: '1',
      number: '1',
      name: 'Пёс и бензопила',
      branches: [
        {
          branch_id: 4667,
          teams: [{ id: 1273, name: 'Nippa' }],
        },
      ],
    },
    {
      id: 223270,
      volume: '1',
      number: '2',
      name: null,
      branches: [],
    },
  ],
}

const PAGES_FIXTURE = {
  data: {
    pages: [
      { slug: 2, url: '//manga/chainsaw-man/chapters/1-1/01.png' },
      { slug: 1, url: '//manga/chainsaw-man/chapters/1-1/00.png' },
    ],
  },
}

describe('MangaLibProvider', () => {
  test('serves ru only and matches exact/russian titles with year', async () => {
    const { fetchImpl, calls } = createMockFetch([
      { match: '/api/manga?', reply: () => jsonResponse(SEARCH_FIXTURE) },
    ])
    const provider = new MangaLibProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })

    expect(provider.languages).toEqual(['ru'])
    const hit = await provider.search({
      malId: 116778,
      year: 2018,
      titles: ['Человек-бензопила'],
    })
    expect(hit?.ref).toBe('7965--chainsaw-man')
    expect(calls[0]?.url).toContain('site_id%5B%5D=1')
  })

  test('lists chapters and extracts sorted CDN page URLs with Referer', async () => {
    const { fetchImpl } = createMockFetch([
      { match: '/chapters', reply: () => jsonResponse(CHAPTERS_FIXTURE) },
      { match: '/chapter?', reply: () => jsonResponse(PAGES_FIXTURE) },
    ])
    const provider = new MangaLibProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })

    const chapters = await provider.listChapters(
      { ref: '7965--chainsaw-man', title: 'Chainsaw Man' },
      ['ru']
    )
    expect(chapters).toEqual([
      {
        language: 'ru',
        number: '1',
        ref: '7965--chainsaw-man|1|1|4667',
        title: 'Пёс и бензопила',
        groupName: 'Nippa',
      },
      {
        language: 'ru',
        number: '2',
        ref: '7965--chainsaw-man|1|2|',
      },
    ])

    const pages = await provider.getPages('7965--chainsaw-man|1|1|4667')
    expect(pages).toEqual({
      pages: [
        { url: 'https://img3.cdnlibs.org/manga/chainsaw-man/chapters/1-1/00.png' },
        { url: 'https://img3.cdnlibs.org/manga/chainsaw-man/chapters/1-1/01.png' },
      ],
      headers: { Referer: 'https://mangalib.me/' },
    })
  })

  test('rejects invalid refs and degrades cleanly on failure or kill switch', async () => {
    const { fetchImpl } = createMockFetch([
      { match: '/', reply: () => new Response('fail', { status: 500 }) },
    ])
    const provider = new MangaLibProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    expect(await provider.getPages('bad-ref')).toBeUndefined()
    expect(
      await provider.listChapters({ ref: 'bad', title: 'X' }, ['ru'])
    ).toEqual([])
    expect(
      await provider.listChapters(
        { ref: '7965--chainsaw-man', title: 'X' },
        ['en']
      )
    ).toEqual([])
    expect(
      await provider.search({ malId: 1, titles: ['Chainsaw Man'] })
    ).toBeUndefined()

    const disabled = new MangaLibProvider({
      enabled: false,
      store: createMemoryStore(),
    })
    expect(disabled.languages).toEqual([])
    expect(
      await disabled.search({ malId: 1, titles: ['Chainsaw Man'] })
    ).toBeUndefined()
  })
})
