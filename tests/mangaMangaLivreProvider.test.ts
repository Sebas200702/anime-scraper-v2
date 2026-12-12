import { describe, expect, test } from 'bun:test'
import { MangaLivreProvider } from '../src/libs/manga-providers/mangalivre-provider.js'
import {
  createMockFetch,
  readFixture,
} from './fixtures/manga-shared/mock-fetch.js'

const DIR = 'manga-mangalivre'
const ORIGIN = 'https://mangalivre.blog'
const lookup = { malId: 116778, titles: ['Chainsaw Man'] }

const routes = [
  {
    match: `${ORIGIN}/wp-json/wp/v2/manga?`,
    reply: readFixture(DIR, 'search-chainsaw.json'),
  },
  {
    match: `${ORIGIN}/manga/chainsaw-man/`,
    reply: readFixture(DIR, 'series-chainsaw.html'),
  },
  {
    match: `${ORIGIN}/capitulo/chainsaw-man-capitulo-1/`,
    reply: readFixture(DIR, 'chapter-1.html'),
  },
]

describe('MangaLivreProvider', () => {
  test('serves pt-BR only', () => {
    expect(new MangaLivreProvider().languages).toEqual(['pt-BR'])
    expect(new MangaLivreProvider().id).toBe('mangalivre')
  })

  test('search uses the WP REST endpoint and matches the exact title', async () => {
    const { fetchImpl, calls } = createMockFetch(routes)
    const series = await new MangaLivreProvider({ fetchImpl }).search(lookup)
    expect(series).toEqual({ ref: 'chainsaw-man', title: 'Chainsaw Man' })
    const url = new URL(calls[0]?.url ?? '')
    expect(url.pathname).toBe('/wp-json/wp/v2/manga')
    expect(url.searchParams.get('search')).toBe('Chainsaw Man')
  })

  test('search rejects non-exact titles and survives failures', async () => {
    const { fetchImpl } = createMockFetch(routes)
    const provider = new MangaLivreProvider({ fetchImpl })
    expect(
      await provider.search({ malId: 1, titles: ['Chain'] })
    ).toBeUndefined()
    const down = createMockFetch([])
    expect(
      await new MangaLivreProvider({ fetchImpl: down.fetchImpl }).search(lookup)
    ).toBeUndefined()
  })

  test('listChapters parses number and chapter path from the series HTML', async () => {
    const { fetchImpl, calls } = createMockFetch(routes)
    const chapters = await new MangaLivreProvider({ fetchImpl }).listChapters(
      { ref: 'chainsaw-man', title: 'Chainsaw Man' },
      ['pt-BR']
    )
    expect(calls.map((c) => c.url)).toEqual([`${ORIGIN}/manga/chainsaw-man/`])
    expect(chapters).toEqual([
      {
        language: 'pt-BR',
        number: '232',
        ref: '/capitulo/chainsaw-man-capitulo-232/',
      },
      {
        language: 'pt-BR',
        number: '231',
        ref: '/capitulo/chainsaw-man-capitulo-231/',
      },
      {
        language: 'pt-BR',
        number: '1',
        ref: '/capitulo/chainsaw-man-capitulo-1/',
      },
    ])
  })

  test('listChapters is empty for other languages, bad slugs and failures', async () => {
    const { fetchImpl, calls } = createMockFetch(routes)
    const provider = new MangaLivreProvider({ fetchImpl })
    const series = { ref: 'chainsaw-man', title: '' }
    expect(await provider.listChapters(series, ['en'])).toEqual([])
    expect(
      await provider.listChapters({ ref: '../x', title: '' }, ['pt-BR'])
    ).toEqual([])
    expect(calls).toHaveLength(0)
    const down = createMockFetch([])
    expect(
      await new MangaLivreProvider({ fetchImpl: down.fetchImpl }).listChapters(
        series,
        ['pt-BR']
      )
    ).toEqual([])
  })

  test('getPages returns the reader images only', async () => {
    const { fetchImpl } = createMockFetch(routes)
    const result = await new MangaLivreProvider({ fetchImpl }).getPages(
      '/capitulo/chainsaw-man-capitulo-1/'
    )
    expect(result?.pages).toHaveLength(4)
    expect(result?.pages[0]?.url).toBe(
      'https://livre.xn--c5wx58dnej.online/mui/slimeread/555300/page-001-68fb0fe70f4f.webp'
    )
    expect(result?.headers).toBeUndefined()
  })

  test('getPages refuses refs outside /capitulo/ and survives failures', async () => {
    const { fetchImpl, calls } = createMockFetch(routes)
    const provider = new MangaLivreProvider({ fetchImpl })
    expect(await provider.getPages('https://evil.example/x')).toBeUndefined()
    expect(await provider.getPages('/wp-admin/')).toBeUndefined()
    expect(calls).toHaveLength(0)
    expect(await provider.getPages('/capitulo/missing/')).toBeUndefined()
  })
})
