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

  test('supports dual comic and novela catalogs without cross-contamination and prefers latest version link', async () => {
    const novelId = 'iron-blood-novel_1752094484215'
    const { fetchImpl, calls } = createMockFetch([
      {
        match: 'tipo=novela',
        reply: () =>
          Response.json({
            data: [
              {
                _id: novelId,
                _erotico: 'no',
                _tipo: 'novela',
                the_real_name: 'Iron Blood Sword Hound',
              },
              {
                _id: 'comic-dupe_1',
                _erotico: 'no',
                _tipo: 'manhwa',
                the_real_name: 'Iron Blood Sword Hound',
              },
            ],
          }),
      },
      {
        match: `${API}/manhwa/library?`,
        reply: () =>
          Response.json({
            data: [
              {
                _id: novelId,
                _erotico: 'no',
                _tipo: 'novela',
                the_real_name: 'Iron Blood Sword Hound',
              },
            ],
          }),
      },
      {
        match: `${API}/manhwa/see/${novelId}`,
        reply: () =>
          Response.json({
            _tipo: 'novela',
            chapters: [
              {
                chapter: 1,
                link: `https://manhwaweb.com/leer/${novelId}-1_01`,
                versions: [
                  { link: `https://manhwaweb.com/leer/${novelId}-1_02` },
                ],
              },
            ],
          }),
      },
      {
        match: `${API}/chapters/see_new/${novelId}-1_02`,
        reply: () =>
          Response.json({
            img: [`https://img2mw.xyz/manhwas/${novelId}/chapter_1/001.webp`],
          }),
      },
    ])

    const provider = new ManhwaWebProvider({ fetchImpl })
    expect(provider.supportedMediaKinds).toEqual(['comic', 'novel'])

    // Comic lookup skips `_tipo: 'novela'` rows.
    expect(
      await provider.search({
        malId: 1,
        type: 'manhwa',
        titles: ['Iron Blood Sword Hound'],
      })
    ).toBeUndefined()

    // Novel lookup sends `tipo=novela` and matches only `_tipo: 'novela'`.
    const novelHit = await provider.search({
      malId: 2,
      type: 'light_novel',
      titles: ['Iron Blood Sword Hound'],
    })
    expect(novelHit).toEqual({ ref: novelId, title: 'Iron Blood Sword Hound' })
    const novelSearchUrl = new URL(calls[1]?.url ?? '')
    expect(novelSearchUrl.searchParams.get('tipo')).toBe('novela')

    // Latest version link (`_02`) beats stale top-level link (`_01`).
    const chapters = await provider.listChapters(novelHit!, ['es'])
    expect(chapters).toEqual([
      { language: 'es', number: '1', ref: `${novelId}-1_02` },
    ])

    const pages = await provider.getPages(`${novelId}-1_02`)
    expect(pages).toEqual({
      pages: [
        { url: `https://img2mw.xyz/manhwas/${novelId}/chapter_1/001.webp` },
      ],
      headers: { Referer: 'https://manhwaweb.com/' },
    })
  })
})
