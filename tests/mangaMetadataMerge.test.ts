import { describe, expect, test } from 'bun:test'
import {
  ALL_DRAIN_SOURCES,
  INCREMENTAL_GROUPS,
} from '../src/config/incremental.js'
import { FetchError } from '../src/libs/httpError.js'
import { gatherMangaMetadata } from '../src/libs/manga-metadata/gather.js'
import {
  mergeChapterFacts,
  mergePublication,
} from '../src/libs/manga-metadata/merge.js'
import type { ChapterFact, GetJson } from '../src/libs/manga-metadata/types.js'
import { mangaMetadataTaskRows } from '../src/shared/mangaMetadataTasks.js'
import { mangaIdForTask } from '../src/shared/refreshTarget.js'

describe('mergeChapterFacts', () => {
  test('official date wins, MangaDex titles win, rows sorted', () => {
    const facts: ChapterFact[] = [
      {
        number: '10',
        source: 'mangadex',
        title: 'Fan title',
        publishedAt: '2020-01-09',
      },
      {
        number: '10',
        source: 'mangadex',
        official: true,
        title: 'Official',
        volume: '2',
      },
      {
        number: '10',
        source: 'mangaupdates',
        publishedAt: '2020-01-05',
        official: false,
        publishedBy: 'Fans',
      },
      {
        number: '10',
        source: 'mangaupdates',
        publishedAt: '2020-01-07',
        official: true,
        publishedBy: 'Viz',
      },
      { number: '9.5', source: 'mangadex', titleNative: '番外' },
    ]
    expect(mergeChapterFacts(facts)).toEqual([
      {
        number: '9.5',
        volume: null,
        title: null,
        titleNative: '番外',
        publishedAt: null,
        publishedOfficial: false,
        publishedBy: null,
        pageCount: null,
        sources: ['mangadex'],
      },
      {
        number: '10',
        volume: '2',
        title: 'Official',
        titleNative: null,
        publishedAt: '2020-01-07',
        publishedOfficial: true,
        publishedBy: 'Viz',
        pageCount: null,
        sources: ['mangadex', 'mangaupdates'],
      },
    ])
  })

  test('without official releases MangaUpdates beats the MangaDex upload date', () => {
    const [row] = mergeChapterFacts([
      { number: '1', source: 'mangadex', publishedAt: '2019-01-01' },
      {
        number: '1',
        source: 'mangaupdates',
        publishedAt: '2019-03-01',
        publishedBy: 'Fans',
      },
    ])
    expect(row?.publishedAt).toBe('2019-03-01')
    expect(row?.publishedOfficial).toBe(false)
  })
})

describe('volume sanity', () => {
  test('a volume below an earlier chapter is a mislabel and is dropped', () => {
    const rows = mergeChapterFacts([
      { number: '1', source: 'mangadex', volume: '1' },
      { number: '200', source: 'mangadex', volume: '22' },
      { number: '232', source: 'mangadex', official: true, volume: '1' },
    ])
    expect(rows.map((row) => row.volume)).toEqual(['1', '22', null])
  })
})

describe('mergePublication', () => {
  test('MangaUpdates scalars beat MangaBaka; latest chapter from rows', () => {
    const rows = mergeChapterFacts([
      {
        number: '232',
        source: 'mangaupdates',
        publishedAt: '2026-03-24',
        official: true,
      },
      { number: '233', source: 'mangadex' },
    ])
    const publication = mergePublication(
      {
        mangaId: 1,
        ids: {},
        chapters: [],
        volumes: [],
        publication: [
          {
            source: 'mangabaka',
            facts: {
              totalChapters: 230,
              licensed: false,
              publishers: [{ name: 'Shueisha', type: 'Original' }],
              magazines: [],
            },
          },
          {
            source: 'mangaupdates',
            facts: {
              latestChapter: '231',
              licensed: true,
              publishers: [{ name: 'SHUEISHA', type: 'Original' }],
              magazines: ['Jump'],
            },
          },
        ],
      },
      rows
    )
    expect(publication).toMatchObject({
      latestChapter: '232',
      latestChapterAt: '2026-03-24',
      totalChapters: 230,
      licensed: true,
      publishers: [{ name: 'Shueisha', type: 'Original' }],
      magazines: ['Jump'],
      sources: ['mangabaka', 'mangadex', 'mangaupdates'],
    })
  })

  test('nothing gathered → null', () => {
    expect(
      mergePublication(
        { mangaId: 1, ids: {}, chapters: [], volumes: [], publication: [] },
        []
      )
    ).toBeNull()
  })
})

describe('gatherMangaMetadata', () => {
  const context = { mangaId: 116778, titles: ['Chainsaw Man'], ids: {} }

  test('stored ids skip lookups; a failing source is dropped', async () => {
    const urls: string[] = []
    const getJson: GetJson = async (url) => {
      urls.push(url)
      if (url.includes('mangabaka')) throw new Error('down')
      if (url.includes('/series/')) return { series_id: 5, publishers: [] }
      if (url.includes('releases')) return { total_hits: 0, results: [] }
      if (url.includes('/cover?'))
        return {
          total: 1,
          data: [
            { attributes: { volume: '1', fileName: 'a.jpg', locale: 'ja' } },
          ],
        }
      if (url.includes('/aggregate'))
        return {
          volumes: {
            '1': { volume: '1', chapters: { '1': { chapter: '1' } } },
          },
        }
      return { total: 0, data: [] }
    }
    const result = await gatherMangaMetadata(
      { ...context, ids: { mangaupdatesId: 5, mangadexId: 'md' } },
      getJson
    )
    expect(urls.some((url) => url.includes('/manga?'))).toBe(false)
    expect(result.ids).toEqual({ mangaupdatesId: 5, mangadexId: 'md' })
    expect(result.chapters).toEqual([
      { number: '1', source: 'mangadex', volume: '1' },
    ])
    expect(result.publication.map((p) => p.source)).toEqual(['mangaupdates'])
    expect(result.volumes).toEqual([
      {
        volume: '1',
        coverUrl: 'https://uploads.mangadex.org/covers/md/a.jpg.512.jpg',
        coverLocale: 'ja',
      },
    ])
  })

  test('every source failing rethrows (the task retries)', async () => {
    const getJson: GetJson = async () => {
      throw new Error('offline')
    }
    await expect(
      gatherMangaMetadata({ ...context, ids: { mangaupdatesId: 5 } }, getJson)
    ).rejects.toThrow('offline')
  })
})

describe('gatherMangaMetadata crosswalk', () => {
  test('MangaDex links.mu gives the MangaUpdates id; MangaBaka is skipped', async () => {
    const urls: string[] = []
    const getJson: GetJson = async (url) => {
      urls.push(url)
      if (url.includes('/manga?'))
        return {
          data: [
            {
              id: 'md',
              attributes: { links: { mal: '116778', mu: 'ylx5wzn' } },
            },
          ],
        }
      if (url.includes('/series/')) return { series_id: 1, publishers: [] }
      if (url.includes('releases')) return { total_hits: 0, results: [] }
      return { total: 0, data: [] }
    }
    const result = await gatherMangaMetadata(
      { mangaId: 116778, titles: ['Chainsaw Man'], ids: {} },
      getJson
    )
    expect(result.ids).toEqual({
      mangaupdatesId: 75336092483,
      mangadexId: 'md',
    })
    expect(urls.some((url) => url.includes('mangabaka'))).toBe(false)
  })

  test('MangaBaka fills the MangaUpdates id when MangaDex has none', async () => {
    const getJson: GetJson = async (url) => {
      if (url.includes('/manga?')) return { data: [] }
      if (url.includes('mangabaka'))
        return {
          data: { series: [{ id: 9, source: { manga_updates: { id: 'a' } } }] },
        }
      if (url.includes('/series/')) return { series_id: 10, publishers: [] }
      return { total_hits: 0, results: [] }
    }
    const result = await gatherMangaMetadata(
      { mangaId: 1, titles: ['X'], ids: {} },
      getJson
    )
    expect(result.ids).toEqual({ mangabakaId: 9, mangaupdatesId: 10 })
  })
})

describe('gatherMangaMetadata transient failures', () => {
  test('a proxy-blocked MangaUpdates (403) retries the task too', async () => {
    const getJson: GetJson = async (url) => {
      if (url.includes('/manga?'))
        return {
          data: [{ id: 'md', attributes: { links: { mal: '1', mu: 'a' } } }],
        }
      if (url.includes('mangaupdates'))
        throw new FetchError({ kind: 'blocked', url, status: 403 })
      return { total: 0, data: [], volumes: {} }
    }
    await expect(
      gatherMangaMetadata({ mangaId: 1, titles: ['X'], ids: {} }, getJson)
    ).rejects.toBeInstanceOf(FetchError)
  })

  test('a rate-limited MangaUpdates retries the task instead of saving a hole', async () => {
    const getJson: GetJson = async (url) => {
      if (url.includes('/manga?'))
        return {
          data: [{ id: 'md', attributes: { links: { mal: '1', mu: 'a' } } }],
        }
      if (url.includes('mangaupdates'))
        throw new FetchError({ kind: 'rate_limit', url })
      return { total: 0, data: [], volumes: {} }
    }
    await expect(
      gatherMangaMetadata({ mangaId: 1, titles: ['X'], ids: {} }, getJson)
    ).rejects.toBeInstanceOf(FetchError)
  })
})

describe('incremental group', () => {
  test('mangaMetadata drains in its own group, not in slow', () => {
    expect(INCREMENTAL_GROUPS.manga).toEqual(['mangaMetadata'])
    expect(INCREMENTAL_GROUPS.slow).not.toContain('mangaMetadata')
    expect(ALL_DRAIN_SOURCES).toContain('mangaMetadata')
  })
})

describe('tasks', () => {
  test('one task per missing manga, popular first', () => {
    const rows = mangaMetadataTaskRows([1, 2, 3], new Set(['manga_metadata_2']))
    expect(rows.map((row) => [row.entityId, row.priority])).toEqual([
      ['manga_metadata_1', 20],
      ['manga_metadata_3', 20],
    ])
  })

  test('mangaIdForTask reads payload or entity id', () => {
    expect(mangaIdForTask({ entityId: 'x', payload: { mangaId: 7 } })).toBe(7)
    expect(mangaIdForTask({ entityId: 'manga_metadata_8', payload: {} })).toBe(
      8
    )
    expect(mangaIdForTask({ entityId: 'anime_1', payload: {} })).toBeUndefined()
  })
})
