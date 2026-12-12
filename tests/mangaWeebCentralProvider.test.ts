import { describe, expect, test } from 'bun:test'
import { MinIntervalGate } from '../src/libs/manga-providers/http.js'
import { WeebCentralProvider } from '../src/libs/manga-providers/weebcentral-provider.js'
import {
  createMockFetch,
  readFixture,
} from './fixtures/manga-shared/mock-fetch.js'

const DIR = 'manga-weebcentral'
const ORIGIN = 'https://weebcentral.com'
const SERIES_ID = '01J76XYCRVY3QGYAMRR3STW941'
const CHAPTER_ID = '01KMG70ZY7V9NGC9NWCXSTD628'
const lookup = { malId: 116778, titles: ['Chainsaw Man'] }

const routes = [
  {
    match: `${ORIGIN}/search/data?`,
    reply: readFixture(DIR, 'search-chainsaw.html'),
  },
  {
    match: `${ORIGIN}/series/${SERIES_ID}/full-chapter-list`,
    reply: readFixture(DIR, 'chapter-list.html'),
  },
  {
    match: `${ORIGIN}/chapters/${CHAPTER_ID}/images?`,
    reply: readFixture(DIR, 'chapter-images.html'),
  },
]

const instant = () => new MinIntervalGate(0)

describe('WeebCentralProvider', () => {
  test('serves en only', () => {
    const provider = new WeebCentralProvider({ gate: instant() })
    expect(provider.id).toBe('weebcentral')
    expect(provider.languages).toEqual(['en'])
  })

  test('search finds the exact series (not the Color or spin-off entries)', async () => {
    const { fetchImpl, calls } = createMockFetch(routes)
    const series = await new WeebCentralProvider({
      fetchImpl,
      gate: instant(),
    }).search(lookup)
    expect(series).toEqual({ ref: SERIES_ID, title: 'Chainsaw Man' })
    const url = new URL(calls[0]?.url ?? '')
    expect(url.pathname).toBe('/search/data')
    expect(url.searchParams.get('text')).toBe('Chainsaw Man')
    expect(calls[0]?.headers['hx-request']).toBe('true')
  })

  test('search rejects near matches and survives failures', async () => {
    const { fetchImpl } = createMockFetch(routes)
    const provider = new WeebCentralProvider({ fetchImpl, gate: instant() })
    expect(
      await provider.search({ malId: 1, titles: ['Chainsaw'] })
    ).toBeUndefined()
    const down = createMockFetch([])
    expect(
      await new WeebCentralProvider({
        fetchImpl: down.fetchImpl,
        gate: instant(),
      }).search(lookup)
    ).toBeUndefined()
  })

  test('listChapters reads /chapters/<id> links with their labels', async () => {
    const { fetchImpl } = createMockFetch(routes)
    const chapters = await new WeebCentralProvider({
      fetchImpl,
      gate: instant(),
    }).listChapters({ ref: SERIES_ID, title: '' }, ['en'])
    expect(chapters).toEqual([
      { language: 'en', number: 'Chapter 232', ref: CHAPTER_ID },
      {
        language: 'en',
        number: 'Chapter 231',
        ref: '01KKC4GD649K4CQP9XHY98Y1PF',
      },
      {
        language: 'en',
        number: 'Chapter 1',
        ref: '01J76XZ1BXVF936JYNCR7GFKKQ',
      },
    ])
  })

  test('listChapters is empty for other languages, bad ids and failures', async () => {
    const { fetchImpl, calls } = createMockFetch(routes)
    const provider = new WeebCentralProvider({ fetchImpl, gate: instant() })
    expect(
      await provider.listChapters({ ref: SERIES_ID, title: '' }, ['es'])
    ).toEqual([])
    expect(
      await provider.listChapters({ ref: '../x', title: '' }, ['en'])
    ).toEqual([])
    expect(calls).toHaveLength(0)
    expect(
      await provider.listChapters(
        { ref: '01ZZZZZZZZZZZZZZZZZZZZZZZZ', title: '' },
        ['en']
      )
    ).toEqual([])
  })

  test('getPages returns only the Page N images', async () => {
    const { fetchImpl, calls } = createMockFetch(routes)
    const result = await new WeebCentralProvider({
      fetchImpl,
      gate: instant(),
    }).getPages(CHAPTER_ID)
    expect(result?.pages.map((p) => p.url)).toEqual([
      'https://scans-hot.planeptune.us/manga/Chainsaw-Man/0232-001.png',
      'https://scans-hot.planeptune.us/manga/Chainsaw-Man/0232-002.png',
      'https://scans-hot.planeptune.us/manga/Chainsaw-Man/0232-003.png',
    ])
    expect(result?.headers).toBeUndefined()
    const url = new URL(calls[0]?.url ?? '')
    expect(url.searchParams.get('reading_style')).toBe('long_strip')
  })

  test('getPages rejects malformed refs and survives failures', async () => {
    const { fetchImpl, calls } = createMockFetch(routes)
    const provider = new WeebCentralProvider({ fetchImpl, gate: instant() })
    expect(await provider.getPages('../../etc')).toBeUndefined()
    expect(calls).toHaveLength(0)
    expect(
      await provider.getPages('01ZZZZZZZZZZZZZZZZZZZZZZZZ')
    ).toBeUndefined()
  })

  test('spaces its requests by the min interval (Crawl-delay etiquette)', async () => {
    const waits: number[] = []
    let clock = 0
    const gate = new MinIntervalGate(
      2000,
      () => clock,
      async (ms) => {
        waits.push(ms)
        clock += ms
      }
    )
    const { fetchImpl } = createMockFetch(routes)
    const provider = new WeebCentralProvider({ fetchImpl, gate })
    await provider.search(lookup)
    await provider.listChapters({ ref: SERIES_ID, title: '' }, ['en'])
    await provider.getPages(CHAPTER_ID)
    expect(waits).toEqual([2000, 2000])
  })
})

describe('MinIntervalGate', () => {
  test('serializes concurrent callers into distinct slots', async () => {
    const waits: number[] = []
    const gate = new MinIntervalGate(
      100,
      () => 0,
      async (ms) => {
        waits.push(ms)
      }
    )
    await Promise.all([gate.wait(), gate.wait(), gate.wait()])
    expect(waits).toEqual([100, 200])
  })
})
