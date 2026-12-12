import { describe, expect, test } from 'bun:test'
import { idsToFill, parseAnizipIds } from '../../src/libs/images/anizip/ids.js'
import { trimPayload } from '../../src/libs/images/anizip/parse.js'
import { tmdbArtItems } from '../../src/libs/images/tmdb/art.js'
import { artworksForSeries } from '../../src/libs/images/tvdb/shared.js'

describe('parseAnizipIds', () => {
  const entry = trimPayload(40748, {
    mappings: { mal_id: 40748, thetvdb_id: 377543, themoviedb_id: '95479' },
  })

  test('keeps TVDB and TMDB ids in the trimmed cache entry', () => {
    expect(parseAnizipIds(40748, entry)).toEqual({
      tvdbId: 377543,
      tmdbId: 95479,
    })
  })

  test('ignores an answer for another MAL id or without ids', () => {
    expect(parseAnizipIds(1, entry)).toBeNull()
    expect(
      parseAnizipIds(5, trimPayload(5, { mappings: { mal_id: 5 } }))
    ).toBeNull()
  })

  test('only fills ids that are still NULL', () => {
    const found = { tvdbId: 377543, tmdbId: 95479 }
    expect(idsToFill(undefined, found)).toEqual({ tvdb: true, tmdb: true })
    expect(idsToFill({ tvdbId: 1, tmdbId: null }, found)).toEqual({
      tvdb: false,
      tmdb: true,
    })
  })
})

describe('artworksForSeries', () => {
  const art = (type: number, image: string, language: string | null) => ({
    type,
    image,
    language,
  })
  const raw = {
    data: {
      artworks: [
        art(23, 'https://tvdb/logo-fra.png', 'fra'),
        art(23, 'https://tvdb/logo-eng.png', 'eng'),
        ...Array.from({ length: 12 }, (_, i) =>
          art(3, `https://tvdb/bg-${i}.jpg`, null)
        ),
        art(2, 'https://tvdb/poster.jpg', 'eng'),
      ],
    },
  } as never

  test('fills each anime gap, capped, English first, posters never', () => {
    const items = artworksForSeries(raw, {
      tvdbId: 267440,
      type: null,
      missing: { 16498: ['clearlogo', 'background'], 25777: ['clearlogo'] },
    })
    const logos = items.filter(
      (i) => i.entityId === 16498 && i.mediaType === 'clearlogo'
    )
    expect(logos.map((i) => i.src)).toEqual([
      'https://tvdb/logo-eng.png',
      'https://tvdb/logo-fra.png',
    ])
    expect(items.filter((i) => i.mediaType === 'background')).toHaveLength(10)
    expect(items.filter((i) => i.entityId === 25777)).toHaveLength(2)
    expect(items.some((i) => i.mediaType === 'poster')).toBe(false)
  })

  test('keeps every row of every listed type without caps (--all)', () => {
    const items = artworksForSeries(
      raw,
      {
        tvdbId: 267440,
        type: null,
        missing: { 16498: ['clearlogo', 'background', 'poster'] },
      },
      null
    )
    expect(items.filter((i) => i.mediaType === 'background')).toHaveLength(12)
    expect(items.filter((i) => i.mediaType === 'poster')).toHaveLength(1)
  })
})

describe('tmdbArtItems', () => {
  const payload = {
    logos: [
      { file_path: '/ja.png', iso_639_1: 'ja', vote_average: 9 },
      { file_path: '/en.png', iso_639_1: 'en', vote_average: 1 },
    ],
    backdrops: [
      { file_path: '/text.jpg', iso_639_1: 'en', vote_average: 9 },
      { file_path: '/clean.jpg', iso_639_1: null, vote_average: 1 },
    ],
  }

  test('orders logos English first and backdrops text-less first', () => {
    const items = tmdbArtItems(40748, payload, ['clearlogo', 'background'])
    expect(items.map((i) => [i.mediaType, i.src, i.language])).toEqual([
      ['clearlogo', 'https://image.tmdb.org/t/p/original/en.png', 'eng'],
      ['clearlogo', 'https://image.tmdb.org/t/p/original/ja.png', 'jpn'],
      ['background', 'https://image.tmdb.org/t/p/original/clean.jpg', null],
      ['background', 'https://image.tmdb.org/t/p/original/text.jpg', 'eng'],
    ])
  })

  test('adds posters, Japanese first, and drops caps when asked', () => {
    const posters = Array.from({ length: 6 }, (_, i) => ({
      file_path: `/p${i}.jpg`,
      iso_639_1: i === 5 ? 'ja' : 'en',
    }))
    const capped = tmdbArtItems(1, { posters }, ['poster'])
    expect(capped).toHaveLength(4)
    expect(capped[0]?.src).toBe('https://image.tmdb.org/t/p/original/p5.jpg')
    expect(tmdbArtItems(1, { posters }, ['poster'], false)).toHaveLength(6)
  })

  test('only returns the media types the anime is missing', () => {
    const items = tmdbArtItems(40748, payload, ['clearlogo'])
    expect(items.every((i) => i.mediaType === 'clearlogo')).toBe(true)
  })
})
