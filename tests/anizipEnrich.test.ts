import { describe, expect, test } from 'bun:test'
import {
  type AniZipEpisodeMeta,
  computeEpisodeUpdate,
  enrichAnimeEpisodesFromAniZip,
  needsMetadataFix,
  parseAniZipEpisodes,
} from '../src/libs/episodes/anizip-enrich.js'

describe('parseAniZipEpisodes', () => {
  test('reads numeric keys only, skips special keys, and sorts ascending', () => {
    const payload = {
      episodes: {
        S1: {
          title: { en: 'Special 1' },
          overview: 'Recap',
          airDate: '2024-01-01',
          runtime: 24,
          image: 'https://cdn.example.com/s1.jpg',
        },
        OP: {
          title: { en: 'Opening' },
        },
        '10': {
          title: { en: 'Episode Ten' },
          overview: '  Tenth episode overview.  ',
          airDate: '2026-09-20T00:00:00Z',
          runtime: 24,
          image: 'https://cdn.example.com/ep10.jpg',
        },
        '2': {
          title: { en: 'Episode Two' },
          overview: '',
          airDate: '2026-07-26',
          length: 23,
          image: 'https://cdn.example.com/ep2.jpg',
        },
      },
    }

    const parsed = parseAniZipEpisodes(payload)
    expect(parsed.map((ep) => ep.number)).toEqual([2, 10])
    expect(parsed[0]).toEqual({
      number: 2,
      title: 'Episode Two',
      synopsis: null,
      aired: '2026-07-26',
      duration: '23 min',
      image: 'https://cdn.example.com/ep2.jpg',
    })
    expect(parsed[1]).toEqual({
      number: 10,
      title: 'Episode Ten',
      synopsis: 'Tenth episode overview.',
      aired: '2026-09-20',
      duration: '24 min',
      image: 'https://cdn.example.com/ep10.jpg',
    })
  })

  test('applies title fallback (en -> x-jat -> ja) and normalizes backticks', () => {
    const payload = {
      episodes: {
        '1': {
          title: {
            en: '  Luffy`s Dream  ',
            'x-jat': 'Rufi no Yume',
            ja: 'ルフィの夢',
          },
        },
        '2': {
          title: {
            en: '   ',
            'x-jat': 'Zoro`s Promise',
            ja: 'ゾロの約束',
          },
        },
        '3': {
          title: {
            ja: 'ナミの航海',
          },
        },
        '4': {
          title: {},
        },
      },
    }

    const parsed = parseAniZipEpisodes(payload)
    expect(parsed.map((ep) => ep.title)).toEqual([
      "Luffy's Dream",
      "Zoro's Promise",
      'ナミの航海',
      null,
    ])
  })

  test('validates ISO dates, positive durations, and https-only image URLs', () => {
    const payload = {
      episodes: {
        '1': {
          title: { en: 'Valid' },
          airDate: '2026-09-20',
          runtime: 0,
          length: 25,
          image: 'https://image.tmdb.org/t/p/original/ep1.jpg',
        },
        '2': {
          title: { en: 'Invalid fields' },
          airDate: 'TBD',
          runtime: -5,
          length: 0,
          image: 'http://insecure.example.com/ep2.jpg',
        },
        '3': {
          title: { en: 'Malformed URL' },
          airDate: '2026/09/20',
          image: 'not-a-url',
        },
      },
    }

    const parsed = parseAniZipEpisodes(payload)
    expect(parsed[0]).toMatchObject({
      aired: '2026-09-20',
      duration: '25 min',
      image: 'https://image.tmdb.org/t/p/original/ep1.jpg',
    })
    expect(parsed[1]).toMatchObject({
      aired: null,
      duration: null,
      image: null,
    })
    expect(parsed[2]).toMatchObject({
      aired: null,
      duration: null,
      image: null,
    })
  })

  test('returns empty array for malformed payloads', () => {
    expect(parseAniZipEpisodes(null)).toEqual([])
    expect(parseAniZipEpisodes({})).toEqual([])
    expect(parseAniZipEpisodes({ episodes: [] })).toEqual([])
  })
})

describe('computeEpisodeUpdate and needsMetadataFix', () => {
  const incoming: AniZipEpisodeMeta = {
    number: 1179,
    title: 'A New Dawn on Elbaf',
    synopsis: 'The Straw Hats set sail toward a new adventure.',
    aired: '2026-09-20',
    duration: '24 min',
    image: 'https://image.tmdb.org/t/p/original/1179.jpg',
  }

  test('fills empty or generic placeholder titles, null synopsis, duration and aired', () => {
    const existingEmpty = {
      title: '   ',
      synopsis: null,
      aired: null,
      duration: null,
    }
    expect(needsMetadataFix(existingEmpty, incoming)).toBe(true)
    expect(computeEpisodeUpdate(existingEmpty, incoming)).toEqual({
      title: 'A New Dawn on Elbaf',
      synopsis: 'The Straw Hats set sail toward a new adventure.',
      aired: '2026-09-20',
      duration: '24 min',
    })

    const existingPlaceholder = {
      title: 'Episode 1179',
      synopsis: '',
      aired: '2026-09-20',
      duration: '24 min',
    }
    expect(computeEpisodeUpdate(existingPlaceholder, incoming)).toEqual({
      title: 'A New Dawn on Elbaf',
      synopsis: 'The Straw Hats set sail toward a new adventure.',
    })
  })

  test('preserves existing valid titles, synopses, and durations unless forceOverwrite is true', () => {
    const existingValid = {
      title: 'Custom Existing Title',
      synopsis: 'Existing synopsis text.',
      aired: '2013-06-09',
      duration: '23 min',
    }

    // Without forceOverwrite: nothing is touched (aired is fill-only)
    expect(computeEpisodeUpdate(existingValid, incoming)).toEqual({})

    // With forceOverwrite: all non-null incoming fields overwrite
    expect(
      computeEpisodeUpdate(existingValid, incoming, { forceOverwrite: true })
    ).toEqual({
      title: 'A New Dawn on Elbaf',
      synopsis: 'The Straw Hats set sail toward a new adventure.',
      aired: '2026-09-20',
      duration: '24 min',
    })
  })

  test('returns empty patch when episode is already up-to-date', () => {
    const upToDate = {
      title: 'A New Dawn on Elbaf',
      synopsis: 'The Straw Hats set sail toward a new adventure.',
      aired: '2026-09-20',
      duration: '24 min',
    }
    expect(needsMetadataFix(upToDate, incoming)).toBe(false)
    expect(computeEpisodeUpdate(upToDate, incoming)).toEqual({})
  })
})

describe('computeEpisodeUpdate aired (fill-only)', () => {
  const incoming: AniZipEpisodeMeta = {
    number: 1,
    title: null,
    synopsis: null,
    aired: '2026-09-20',
    duration: null,
    image: null,
  }
  const existing = (aired: string | null) => ({
    title: 'Real Title',
    synopsis: 'x',
    aired,
    duration: '24 min',
  })
  const range = (from: string | null, to: string | null) => ({
    animeAired: { from, to },
  })

  test('fills NULL or blank aired', () => {
    expect(computeEpisodeUpdate(existing(null), incoming)).toEqual({
      aired: '2026-09-20',
    })
    expect(computeEpisodeUpdate(existing('  '), incoming)).toEqual({
      aired: '2026-09-20',
    })
  })

  test('keeps a stored date that differs but is inside the range', () => {
    expect(
      computeEpisodeUpdate(
        existing('2026-09-13'),
        incoming,
        range('2026-07-01', '2026-12-25')
      )
    ).toEqual({})
  })

  test('keeps a stored date within 31 days outside the range', () => {
    expect(
      computeEpisodeUpdate(
        existing('2026-06-01'),
        incoming,
        range('2026-07-01', '2026-12-25')
      )
    ).toEqual({})
    expect(
      computeEpisodeUpdate(
        existing('2027-01-25'),
        incoming,
        range('2026-07-01', '2026-12-25')
      )
    ).toEqual({})
  })

  test('replaces a stored date more than 31 days before aired_from', () => {
    expect(
      computeEpisodeUpdate(
        existing('2026-05-29'),
        incoming,
        range('2026-07-01', '2026-12-25')
      )
    ).toEqual({ aired: '2026-09-20' })
  })

  test('replaces a stored date more than 31 days after aired_to', () => {
    expect(
      computeEpisodeUpdate(
        existing('2027-01-27'),
        incoming,
        range('2026-07-01', '2026-12-25')
      )
    ).toEqual({ aired: '2026-09-20' })
  })

  test('Jan 1 aired_to counts as the end of that year', () => {
    // 2026-12-31 is inside; 2027-01-31 is exactly 31 days after -> kept
    expect(
      computeEpisodeUpdate(
        existing('2027-01-30'),
        incoming,
        range('2026-01-01', '2026-01-01')
      )
    ).toEqual({})
    expect(
      computeEpisodeUpdate(
        existing('2027-02-05'),
        incoming,
        range('2026-01-01', '2026-01-01')
      )
    ).toEqual({ aired: '2026-09-20' })
  })

  test('NULL aired_to has no upper bound', () => {
    expect(
      computeEpisodeUpdate(
        existing('2031-01-01'),
        incoming,
        range('2026-07-01', null)
      )
    ).toEqual({})
  })

  test('no range info keeps a stored date', () => {
    expect(computeEpisodeUpdate(existing('2013-06-09'), incoming)).toEqual({})
  })

  test('forceOverwrite still overwrites any differing date', () => {
    expect(
      computeEpisodeUpdate(existing('2026-09-13'), incoming, {
        forceOverwrite: true,
        ...range('2026-07-01', '2026-12-25'),
      })
    ).toEqual({ aired: '2026-09-20' })
  })

  test('non-force never overwrites a real title; placeholder/empty is filled', () => {
    const withTitle = { ...incoming, title: 'New' }
    expect(
      computeEpisodeUpdate(
        { ...existing(null), title: 'Real Title' },
        withTitle
      )
    ).toEqual({ aired: '2026-09-20' })
    for (const title of ['Episode 7', '', '  ']) {
      expect(
        computeEpisodeUpdate({ ...existing('2026-09-20'), title }, withTitle)
      ).toEqual({ title: 'New' })
    }
  })
})

describe('enrichAnimeEpisodesFromAniZip', () => {
  const createNoopDb = () => ({}) as never

  test('handles HTTP 404 gracefully without throwing', async () => {
    const fetchImpl = (async () =>
      new Response('Not Found', { status: 404 })) as unknown as typeof fetch

    const result = await enrichAnimeEpisodesFromAniZip(createNoopDb(), 999999, {
      fetchImpl,
      baseUrl: 'https://api.ani.zip',
    })

    expect(result.ok).toBe(false)
    expect(result.malId).toBe(999999)
    expect(result.updatedEpisodes).toBe(0)
    expect(result.insertedEpisodes).toBe(0)
    expect(result.insertedThumbnails).toBe(0)
    expect(result.error).toContain('404')
  })

  test('handles network errors gracefully without throwing', async () => {
    const fetchImpl = (async () => {
      throw new Error('ECONNREFUSED')
    }) as unknown as typeof fetch

    const result = await enrichAnimeEpisodesFromAniZip(createNoopDb(), 21, {
      fetchImpl,
    })

    expect(result.ok).toBe(false)
    expect(result.malId).toBe(21)
    expect(result.updatedEpisodes).toBe(0)
    expect(result.insertedEpisodes).toBe(0)
    expect(result.insertedThumbnails).toBe(0)
    expect(result.error).toContain('ECONNREFUSED')
  })

  test('updates stale episodes, inserts missing episodes when enabled, and upserts thumbnails', async () => {
    const updates: Array<Record<string, unknown>> = []
    const inserts: Array<unknown> = []
    let nextEpisodeId = 200

    const mockDb = {
      select: (fields: Record<string, unknown>) => ({
        from: () => ({
          where: async () =>
            'from' in fields
              ? [{ from: new Date('2026-07-01'), to: new Date('2026-12-25') }]
              : [
                  {
                    id: 101,
                    number: 1,
                    title: 'Episode 1',
                    synopsis: null,
                    aired: '2013-06-09',
                    duration: null,
                  },
                  {
                    id: 102,
                    number: 2,
                    title: 'Already Good',
                    synopsis: 'Existing synopsis',
                    aired: '2026-09-27',
                    duration: '24 min',
                  },
                ],
        }),
      }),
      update: () => ({
        set: (patch: Record<string, unknown>) => ({
          where: async () => {
            updates.push(patch)
          },
        }),
      }),
      insert: () => ({
        values: (vals: unknown) => {
          inserts.push(vals)
          return {
            onConflictDoNothing: () => ({
              returning: async () => {
                if (Array.isArray(vals)) {
                  return vals.map((_, i) => ({ id: i + 1 }))
                }
                nextEpisodeId += 1
                return [{ id: nextEpisodeId }]
              },
            }),
          }
        },
      }),
    }

    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({
          episodes: {
            '1': {
              title: { en: 'Real Episode 1' },
              overview: 'Episode 1 synopsis.',
              airDate: '2026-09-20',
              runtime: 24,
              image: 'https://cdn.example.com/1.jpg',
            },
            '2': {
              title: { en: 'Different Title' },
              overview: 'Different synopsis.',
              airDate: '2026-09-27',
              runtime: 24,
              image: 'https://cdn.example.com/2.jpg',
            },
            '3': {
              title: { en: 'Missing Episode 3' },
              overview: 'Episode 3 synopsis.',
              airDate: '2026-10-04',
              runtime: 24,
              image: 'https://cdn.example.com/3.jpg',
            },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as unknown as typeof fetch

    const result = await enrichAnimeEpisodesFromAniZip(mockDb as never, 21, {
      fetchImpl,
      createMissingEpisodes: true,
    })

    expect(result).toEqual({
      ok: true,
      malId: 21,
      totalParsed: 3,
      updatedEpisodes: 1,
      insertedEpisodes: 1,
      insertedThumbnails: 3,
    })
    expect(updates).toEqual([
      {
        title: 'Real Episode 1',
        synopsis: 'Episode 1 synopsis.',
        aired: '2026-09-20',
        duration: '24 min',
      },
    ])
    expect(inserts).toContainEqual({
      animeId: 21,
      number: 3,
      title: 'Missing Episode 3',
      synopsis: 'Episode 3 synopsis.',
      aired: '2026-10-04',
      duration: '24 min',
    })
    const mediaBatch = inserts.find((entry) => Array.isArray(entry)) as
      | Array<Record<string, unknown>>
      | undefined
    expect(mediaBatch).toHaveLength(3)
    expect(mediaBatch?.[0]).toEqual({
      episodeId: 101,
      mediaType: 'thumbnail',
      src: 'https://cdn.example.com/1.jpg',
      source: 'anizip',
      priority: 50,
    })
  })
})
