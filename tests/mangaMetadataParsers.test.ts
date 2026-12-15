import { describe, expect, test } from 'bun:test'
import { FetchError } from '../src/libs/fetcher.js'
import { chapterNumbersOf } from '../src/libs/manga-metadata/chapter-label.js'
import {
  mangaUpdatesIdFromSlug,
  parseMangaBaka,
} from '../src/libs/manga-metadata/mangabaka.js'
import { parseCovers } from '../src/libs/manga-metadata/mangadex-covers.js'
import { pickLinkedSeries } from '../src/libs/manga-metadata/mangadex-search.js'
import {
  parseAggregate,
  parseFeed,
} from '../src/libs/manga-metadata/mangadex.js'
import {
  parseReleases,
  parseSeries,
} from '../src/libs/manga-metadata/mangaupdates.js'
import {
  createGetJson,
  retryAfterMsOf,
  useMetadataProxyPool,
} from '../src/libs/manga-metadata/transport.js'
import {
  IDENTIFYING_USER_AGENT,
  userAgentFor,
} from '../src/libs/manga-metadata/user-agent.js'

describe('chapterNumbersOf', () => {
  test('numbers, decimals and short ranges', () => {
    expect(chapterNumbersOf('232')).toEqual(['232'])
    expect(chapterNumbersOf('10.5')).toEqual(['10.5'])
    expect(chapterNumbersOf('1-3')).toEqual(['1', '2', '3'])
    expect(chapterNumbersOf(7)).toEqual(['7'])
  })

  test('extras, wide or reversed ranges are dropped', () => {
    expect(chapterNumbersOf('Special')).toEqual([])
    expect(chapterNumbersOf('5-3')).toEqual([])
    expect(chapterNumbersOf('1-200')).toEqual([])
    expect(chapterNumbersOf(null)).toEqual([])
  })
})

describe('MangaBaka', () => {
  test('base-36 MangaUpdates ids', () => {
    expect(mangaUpdatesIdFromSlug('ylx5wzn')).toBe(75336092483)
    expect(mangaUpdatesIdFromSlug('bad slug!')).toBeUndefined()
  })

  test('crosswalk and per-work facts', () => {
    const result = parseMangaBaka({
      data: {
        series: [
          {
            id: 1677,
            state: 'active',
            final_volume: '24',
            total_chapters: 232,
            is_licensed: true,
            publishers: [{ name: 'Shueisha', type: 'Original' }, { type: 'x' }],
            source: {
              manga_updates: { id: 'ylx5wzn' },
              mangadex: { id: 'a77742b1-befd-49a4-bff5-1ad4e6b0ef7b' },
            },
          },
        ],
      },
    })
    expect(result?.ids).toEqual({
      mangabakaId: 1677,
      mangaupdatesId: 75336092483,
      mangadexId: 'a77742b1-befd-49a4-bff5-1ad4e6b0ef7b',
    })
    expect(result?.facts).toEqual({
      finalVolume: 24,
      totalChapters: 232,
      licensed: true,
      publishers: [{ name: 'Shueisha', type: 'Original' }],
      magazines: [],
    })
  })

  test('no series → undefined', () => {
    expect(parseMangaBaka({ data: { series: [] } })).toBeUndefined()
  })
})

describe('MangaUpdates', () => {
  const series = parseSeries({
    series_id: 1,
    latest_chapter: 232,
    licensed: true,
    completed: true,
    anime: { start: 'Vol 1, Chap 1 (S1)', end: '' },
    publishers: [
      { publisher_name: 'Shueisha', type: 'Original' },
      { publisher_name: 'Viz', type: 'English' },
    ],
    publications: [{ publication_name: 'Shuukan Shounen Jump' }],
  })

  test('series facts and official groups', () => {
    expect(series?.facts).toMatchObject({
      latestChapter: '232',
      licensed: true,
      scanlationCompleted: true,
      animeStart: 'Vol 1, Chap 1 (S1)',
      magazines: ['Shuukan Shounen Jump'],
    })
    expect(series?.facts.animeEnd).toBeUndefined()
    expect([...(series?.officialGroups ?? [])]).toEqual(['viz'])
  })

  test('releases: official flag, ranges, undated dropped', () => {
    const { total, facts } = parseReleases(
      {
        total_hits: 3,
        results: [
          {
            record: {
              chapter: '232',
              release_date: '2026-03-24',
              groups: [{ name: 'Viz' }, { name: 'MANGA Plus' }],
            },
          },
          {
            record: {
              chapter: '1-2',
              volume: '1',
              release_date: '2019-01-01',
              groups: [{ name: 'Fan Scans' }],
            },
          },
          { record: { chapter: '5', release_date: null, groups: [] } },
        ],
      },
      series?.officialGroups ?? new Set()
    )
    expect(total).toBe(3)
    expect(facts).toEqual([
      {
        number: '232',
        source: 'mangaupdates',
        publishedAt: '2026-03-24',
        official: true,
        publishedBy: 'Viz',
      },
      ...['1', '2'].map((number) => ({
        number,
        source: 'mangaupdates' as const,
        publishedAt: '2019-01-01',
        official: false,
        volume: '1',
        publishedBy: 'Fan Scans',
      })),
    ])
  })
})

describe('MangaDex', () => {
  test('only the exact MAL link matches', () => {
    const body = {
      data: [
        { id: 'a', attributes: { links: { mal: '999' } } },
        { id: 'b', attributes: { links: { mal: '116778', mu: 'ylx5wzn' } } },
      ],
    }
    expect(pickLinkedSeries(body, 116778)).toEqual({
      id: 'b',
      mangaupdatesId: 75336092483,
    })
    expect(pickLinkedSeries(body, 1)).toBeUndefined()
  })

  test('aggregate yields every number with its volume', () => {
    const facts = parseAggregate({
      volumes: {
        none: { volume: 'none', chapters: { '233': { chapter: '233' } } },
        '1': { volume: '1', chapters: { '1': { chapter: '1' } } },
      },
    })
    expect(facts).toContainEqual({ number: '233', source: 'mangadex' })
    expect(facts).toContainEqual({
      number: '1',
      source: 'mangadex',
      volume: '1',
    })
    expect(facts).toHaveLength(2)
  })

  test('feed: en title, ja native title, official group, date', () => {
    const { facts } = parseFeed({
      total: 3,
      data: [
        {
          attributes: {
            translatedLanguage: 'en',
            chapter: '1',
            volume: '1',
            title: 'Dog & Chainsaw',
            publishAt: '2020-10-06T00:00:00+00:00',
            pages: 55,
          },
          relationships: [
            {
              type: 'scanlation_group',
              attributes: { name: 'MANGA Plus', official: true },
            },
          ],
        },
        {
          attributes: {
            translatedLanguage: 'ja',
            chapter: '1',
            title: '犬とチェンソー',
          },
          relationships: [],
        },
        { attributes: { translatedLanguage: 'es', chapter: '1', title: 'x' } },
      ],
    })
    expect(facts).toEqual([
      {
        number: '1',
        source: 'mangadex',
        official: true,
        title: 'Dog & Chainsaw',
        volume: '1',
        publishedAt: '2020-10-06',
        publishedBy: 'MANGA Plus',
        pageCount: 55,
      },
      {
        number: '1',
        source: 'mangadex',
        official: false,
        titleNative: '犬とチェンソー',
      },
    ])
  })
})

describe('MangaDex covers', () => {
  test('one cover per volume: ja beats en beats others; no-volume skipped', () => {
    const covers = parseCovers('m', [
      {
        data: [
          { attributes: { volume: '2', fileName: 'fr.jpg', locale: 'fr' } },
          { attributes: { volume: '2', fileName: 'en.jpg', locale: 'en' } },
          { attributes: { volume: '1', fileName: 'ja.png', locale: 'ja' } },
          { attributes: { volume: '1', fileName: 'en1.jpg', locale: 'en' } },
          { attributes: { volume: null, fileName: 'main.jpg', locale: 'ja' } },
          { attributes: { volume: '1.1', fileName: 'alt.jpg', locale: 'ja' } },
          { attributes: { volume: '3', fileName: '../evil', locale: 'ja' } },
        ],
      },
    ])
    expect(covers).toEqual([
      {
        volume: '1',
        coverUrl: 'https://uploads.mangadex.org/covers/m/ja.png.512.jpg',
        coverLocale: 'ja',
      },
      {
        volume: '2',
        coverUrl: 'https://uploads.mangadex.org/covers/m/en.jpg.512.jpg',
        coverLocale: 'en',
      },
    ])
  })
})

describe('retryAfterMsOf', () => {
  test('reads MangaUpdates retry_after from the JSON body', () => {
    const error = new FetchError({
      kind: 'rate_limit',
      url: 'https://api.mangaupdates.com/v1/releases/search',
      status: 429,
      snippet: '{"retry_after":57,"reason":"Too many requests"}',
    })
    expect(retryAfterMsOf(error)).toBe(57_000)
  })

  test('falls back to a minute', () => {
    const error = new FetchError({ kind: 'rate_limit', url: 'u' })
    expect(retryAfterMsOf(error)).toBe(60_000)
  })
})

describe('userAgentFor', () => {
  test('identifying name when rotation is off', () => {
    expect(userAgentFor('api.mangaupdates.com', 'p1', false)).toBe(
      IDENTIFYING_USER_AGENT
    )
  })

  test('MangaUpdates rotates by default', () => {
    expect(userAgentFor('api.mangaupdates.com', 'direct')).toContain('Mozilla')
  })

  test('rotation is stable per proxy and limited to MangaUpdates', () => {
    const a = userAgentFor('api.mangaupdates.com', 'http://p1', true)
    expect(a).toContain('Mozilla/5.0')
    expect(userAgentFor('api.mangaupdates.com', 'http://p1', true)).toBe(a)
    expect(userAgentFor('api.mangadex.org', 'http://p1', true)).toBe(
      IDENTIFYING_USER_AGENT
    )
  })
})

describe('createGetJson blocked-proxy swap', () => {
  test('a 403 swaps to another proxy at once and vets the pair', async () => {
    const calls: string[] = []
    const realFetch = globalThis.fetch
    globalThis.fetch = (async (_url: string, init?: { proxy?: string }) => {
      calls.push(init?.proxy ?? 'direct')
      return init?.proxy === 'http://bad:1'
        ? new Response('{"reason":"Forbidden"}', { status: 403 })
        : new Response('{"ok":true}', {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
    }) as typeof fetch
    useMetadataProxyPool(() => ['http://bad:1', 'http://good:2'])
    try {
      const getJson = createGetJson('http://bad:1')
      expect(await getJson('https://api.mangadex.org/manga/x')).toEqual({
        ok: true,
      })
      expect(calls).toEqual(['http://bad:1', 'http://good:2'])
    } finally {
      globalThis.fetch = realFetch
      useMetadataProxyPool(() => [])
    }
  })
})
