import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { confirmSeed } from '../../src/libs/images/artworkRefill/confirmSeed.js'
import * as tvdb from '../../src/libs/tvdb.js'
import { processTvdbSeriesArtworks } from '../../src/processors/tvdbSeriesArtworks.js'
import { tvdbSeriesArtworksRepository } from '../../src/repositories/tvdbSeriesArtworks.js'
import { fetchTmdbImages } from '../../src/services/tmdb.js'
import { fetchTvdbSeriesArtworks } from '../../src/services/tvdbSeriesArtworks.js'
import type { NewMedia, ScrapingTask } from '../../src/types/index.js'
import { anime, gateOf, owner } from './fixtures.js'

const task = (payload: object) => ({ payload }) as unknown as ScrapingTask
const movie = {
  anime: anime(2, 'Monster Movie', { type: 'Movie' }),
  related: [anime(1, 'Monster')],
}
const gate = gateOf(
  [movie],
  [owner('tvdb-series-4', 'Monster'), owner('tmdb-tv-4', 'Monster')]
)
const urls: string[] = []
const spies: { mockRestore(): void }[] = []

const stubFetch = (body: object) => {
  urls.length = 0
  spies.push(
    spyOn(tvdb, 'authenticate').mockResolvedValue('token'),
    spyOn(globalThis, 'fetch').mockImplementation((async (url: unknown) => {
      urls.push(String(url))
      return Response.json(body)
    }) as unknown as typeof fetch)
  )
}
afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore()
})

describe('a queued movie that borrows from its franchise series', () => {
  const input = task({ anime_id: 2, tvdb_id: 4, type: 'Movie' })
  const body = {
    data: {
      genres: [{ name: 'Animation' }],
      artworks: [
        { type: 2, image: 'https://a/poster.jpg' },
        { type: 3, image: 'https://a/bg.jpg' },
      ],
    },
  }

  test('takes no poster of the series', async () => {
    stubFetch(body)
    const raw = await fetchTvdbSeriesArtworks(input, undefined, gate)
    expect(processTvdbSeriesArtworks(raw, input)).toMatchObject({
      borrowed: true,
      artworks: [{ mediaType: 'background' }],
    })
  })

  test('stores only the types it has no art of', async () => {
    const saved: NewMedia[] = []
    const row = (mediaType: string, entityId = 2) => ({
      entityId,
      entityType: 'anime' as const,
      mediaType,
      src: `https://a/${mediaType}-${entityId}.jpg`,
      size: 'default',
    })
    await tvdbSeriesArtworksRepository.saveTvdbSeriesArtworks(
      [
        { borrowed: true, artworks: [row('background'), row('banner')] },
        { artworks: [row('background', 1)] },
      ],
      {
        typesOf: async () => new Map([[2, new Set(['background'])]]),
        save: async (items) => saved.push(...items),
      }
    )
    expect(saved.map((m) => [m.entityId, m.mediaType])).toEqual([
      [2, 'banner'],
      [1, 'background'],
    ])
  })

  const tmdbRun = async (types: string[]) => {
    stubFetch({
      id: 4,
      seasons: [{ season_number: 1, episode_count: 1 }],
      backdrops: [{ file_path: '/b.jpg' }],
    })
    const previous = process.env.TMDB_API_KEY
    process.env.TMDB_API_KEY = 'test'
    const result = await fetchTmdbImages(
      task({ animeId: 2, tmdbId: 4 }),
      undefined,
      gate,
      async () => new Map([[2, new Set(types)]])
    )
    process.env.TMDB_API_KEY = previous ?? ''
    return result
  }

  test('takes no episodes, and a banner only when it has none', async () => {
    expect(await tmdbRun([])).toMatchObject({
      backdrops: [{ file_path: '/b.jpg' }],
      stills: [],
      episodes: [],
    })
    expect(urls.some((url) => url.includes('/season/'))).toBe(false)
    expect((await tmdbRun(['banner'])).backdrops).toEqual([])
  })
})

describe('an id found by seeding', () => {
  const hit = { malId: 2, provider: 'tvdb' as const, id: 4 }
  test('is stored only when the gate confirms it', async () => {
    expect(await confirmSeed(gate, new Set(), hit)).toBe(true)
    expect(await confirmSeed(gate, new Set(), { ...hit, id: 9 })).toBe(false)
  })
  test('never brings back an id the cleanup removed', async () => {
    expect(await confirmSeed(gate, new Set(['2:tvdb:4']), hit)).toBe(false)
  })
})
