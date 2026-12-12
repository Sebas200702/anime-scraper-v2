import { describe, expect, test } from 'bun:test'
import { ManhwaWebProvider } from '../src/libs/manga-providers/manhwaweb-provider.js'
import {
  createMockFetch,
  readFixture,
  readJsonFixture,
} from './fixtures/manga-shared/mock-fetch.js'

const DIR = 'manga-manhwaweb'
const API = 'https://api.manhwaweb.com'
const SERIES = 'chainsaw-man-2022_1692739982121'
const lookup = { malId: 116778, titles: ['Chainsaw Man'] }

const routes = [
  {
    match: `${API}/manhwa/library?`,
    reply: readFixture(DIR, 'library-chainsaw.json'),
  },
  {
    match: `${API}/manhwa/see/${SERIES}`,
    reply: readFixture(DIR, 'see-chainsaw.json'),
  },
  {
    match: `${API}/chapters/see_new/${SERIES}-2_01`,
    reply: readFixture(DIR, 'chapter-2.json'),
  },
]

describe('ManhwaWebProvider', () => {
  test('serves es only', () => {
    const provider = new ManhwaWebProvider()
    expect(provider.id).toBe('manhwaweb')
    expect(provider.languages).toEqual(['es'])
  })

  test('search queries the library and matches the exact title', async () => {
    const { fetchImpl, calls } = createMockFetch(routes)
    const series = await new ManhwaWebProvider({ fetchImpl }).search(lookup)
    expect(series).toEqual({ ref: SERIES, title: 'Chainsaw Man' })
    const url = new URL(calls[0]?.url ?? '')
    expect(url.pathname).toBe('/manhwa/library')
    expect(url.searchParams.get('buscar')).toBe('Chainsaw Man')
    expect(url.searchParams.get('page')).toBe('0')
    expect(calls[0]?.headers.referer).toBe('https://manhwaweb.com/')
  })

  test('search skips adult entries and near matches', async () => {
    const library = readJsonFixture<{ data: { _erotico: string }[] }>(
      DIR,
      'library-chainsaw.json'
    )
    library.data[0]!._erotico = 'si'
    const adult = createMockFetch([
      { match: '/manhwa/library', reply: library },
    ])
    expect(
      await new ManhwaWebProvider({ fetchImpl: adult.fetchImpl }).search(lookup)
    ).toBeUndefined()

    const { fetchImpl } = createMockFetch(routes)
    expect(
      await new ManhwaWebProvider({ fetchImpl }).search({
        malId: 1,
        titles: ['Chain'],
      })
    ).toBeUndefined()
  })

  test('listChapters maps chapters (decimals included) to es refs', async () => {
    const { fetchImpl } = createMockFetch(routes)
    const chapters = await new ManhwaWebProvider({ fetchImpl }).listChapters(
      { ref: SERIES, title: '' },
      ['es']
    )
    expect(chapters).toEqual([
      { language: 'es', number: '1', ref: `${SERIES}-1_01` },
      { language: 'es', number: '2', ref: `${SERIES}-2_01` },
      { language: 'es', number: '7.5', ref: `${SERIES}-7.5_01` },
      { language: 'es', number: '232', ref: `${SERIES}-232_01` },
    ])
  })

  test('listChapters is empty for other languages, bad ids and failures', async () => {
    const { fetchImpl, calls } = createMockFetch(routes)
    const provider = new ManhwaWebProvider({ fetchImpl })
    expect(
      await provider.listChapters({ ref: SERIES, title: '' }, ['en'])
    ).toEqual([])
    expect(
      await provider.listChapters({ ref: '../x/y', title: '' }, ['es'])
    ).toEqual([])
    expect(calls).toHaveLength(0)
    expect(
      await provider.listChapters({ ref: 'nope_1', title: '' }, ['es'])
    ).toEqual([])
  })

  test('getPages returns images plus the Referer the image host demands', async () => {
    const { fetchImpl, calls } = createMockFetch(routes)
    const result = await new ManhwaWebProvider({ fetchImpl }).getPages(
      `${SERIES}-2_01`
    )
    expect(result?.pages).toHaveLength(
      readJsonFixture<{ img: string[] }>(DIR, 'chapter-2.json').img.length
    )
    expect(result?.pages[0]?.url).toBe(
      `https://img1mw.xyz/manhwas/${SERIES}/chapter_2/ver_01/001.jpg`
    )
    expect(result?.headers).toEqual({ Referer: 'https://manhwaweb.com/' })
    expect(calls[0]?.headers.referer).toBe('https://manhwaweb.com/')
  })

  test('getPages rejects malformed refs and survives failures', async () => {
    const { fetchImpl, calls } = createMockFetch(routes)
    const provider = new ManhwaWebProvider({ fetchImpl })
    expect(await provider.getPages('../../x')).toBeUndefined()
    expect(await provider.getPages('a/b')).toBeUndefined()
    expect(calls).toHaveLength(0)
    expect(await provider.getPages('missing_1-1_01')).toBeUndefined()
  })
})
