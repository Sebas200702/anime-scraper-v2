import { describe, expect, test } from 'bun:test'
import { gatherMangaMetadata } from '../src/libs/manga-metadata/gather.js'
import { asDay } from '../src/libs/manga-metadata/json.js'
import {
  mergeChapterFacts,
  mergePublication,
} from '../src/libs/manga-metadata/merge.js'
import type { GetJson } from '../src/libs/manga-metadata/types.js'

const release = (chapter: string, seriesId = 5, date = '2020-01-01') => ({
  record: { chapter, release_date: date, groups: [{ name: 'Fans' }] },
  metadata: { series: { series_id: seriesId } },
})

/** Fake APIs: `chapters` is the MangaDex aggregate, label → chapter ids. */
const api =
  (options: {
    releases?: unknown[]
    chapters?: Record<string, string[]>
    external?: string[]
    urls?: string[]
  }): GetJson =>
  async (url) => {
    options.urls?.push(url)
    if (url.includes('/series/')) return { series_id: 5, publishers: [] }
    if (url.includes('releases')) {
      const results = options.releases ?? []
      return { total_hits: 10_000, results }
    }
    if (url.includes('/aggregate')) {
      const chapters = Object.fromEntries(
        Object.entries(options.chapters ?? {}).map(([chapter, ids]) => [
          chapter,
          { chapter, id: ids[0], others: ids.slice(1) },
        ])
      )
      return { volumes: { none: { volume: 'none', chapters } } }
    }
    if (url.includes('includeExternalUrl=1')) {
      const data = (options.external ?? []).map((id) => ({ id }))
      return { total: data.length, data }
    }
    return { total: 0, data: [] }
  }

const gather = (getJson: GetJson) =>
  gatherMangaMetadata(
    { mangaId: 1, titles: ['X'], ids: { mangaupdatesId: 5, mangadexId: 'md' } },
    getJson
  )
const numbers = (facts: readonly { number: string }[]) =>
  [...new Set(facts.map((fact) => fact.number))].sort(
    (a, b) => Number(a) - Number(b)
  )

describe('split chapters sold on external sites', () => {
  test('a decimal with only external links is rejected; a readable one stays', async () => {
    const result = await gather(
      api({
        chapters: {
          '1': ['x1'],
          '1.1': ['x2'],
          '1.2': ['x3', 'x4'],
          '6.5': ['x5', 'hosted'],
        },
        external: ['x1', 'x2', 'x3', 'x4', 'x5'],
      })
    )
    expect(numbers(result.chapters)).toEqual(['1', '6.5'])
    expect(result.purge?.numbers).toEqual(['1.1', '1.2'])
  })

  test('external links are only asked for when there are decimals', async () => {
    const urls: string[] = []
    await gather(api({ chapters: { '1': ['a'] }, urls }))
    expect(urls.some((url) => url.includes('includeExternalUrl=1'))).toBe(false)
  })
})

describe('MangaUpdates releases', () => {
  test('a site-wide answer is ignored and the stored rows are purged', async () => {
    const urls: string[] = []
    const result = await gather(
      api({ releases: [release('17', 99), release('815', 98)], urls })
    )
    expect(result.chapters).toEqual([])
    expect(result.purge?.foreignReleases).toBe(true)
    expect(urls.filter((url) => url.includes('releases'))).toHaveLength(1)
  })

  test('a year typed as a chapter is rejected; a long series is not', async () => {
    const year = await gather(
      api({ releases: [release('84'), release('2019')] })
    )
    expect(numbers(year.chapters)).toEqual(['84'])
    expect(year.purge?.numbers).toEqual(['2019'])

    const long = await gather(
      api({ releases: [release('1674'), release('1960')] })
    )
    expect(numbers(long.chapters)).toEqual(['1674', '1960'])
    expect(long.purge).toBeUndefined()
  })

  test('a year reported as the latest chapter is ignored', () => {
    const facts = { latestChapter: '2017', publishers: [], magazines: [] }
    const rows = mergeChapterFacts([
      { number: '7', source: 'mangaupdates', publishedAt: '2015-01-01' },
    ])
    const publication = mergePublication(
      {
        mangaId: 1,
        ids: {},
        chapters: [],
        volumes: [],
        publication: [{ source: 'mangaupdates', facts }],
      },
      rows
    )
    expect(publication?.latestChapter).toBe('7')
  })
})

test('placeholder dates are not dates', () => {
  expect(asDay('1111-11-11')).toBeUndefined()
  expect(asDay('0004-01-01')).toBeUndefined()
  expect(asDay('1998-07-04T00:00:00Z')).toBe('1998-07-04')
})
