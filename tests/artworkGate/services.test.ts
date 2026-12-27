import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { SkippedTaskError } from '../../src/libs/skippedTaskError.js'
import * as tvdb from '../../src/libs/tvdb.js'
import { processTvdbSeriesArtworks } from '../../src/processors/tvdbSeriesArtworks.js'
import { fetchTmdbImages } from '../../src/services/tmdb.js'
import { fetchTvdbEpisodes } from '../../src/services/tvdbEpisodes.js'
import { fetchTvdbSeriesArtworks } from '../../src/services/tvdbSeriesArtworks.js'
import type { ScrapingTask } from '../../src/types/index.js'
import { anime, gateOf, owner } from './fixtures.js'

const task = (payload: object) => ({ payload }) as unknown as ScrapingTask
const movie = {
  anime: anime(32281, 'Your Name.', { type: 'Movie' }),
  related: [],
}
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

const foreign = gateOf(
  [movie],
  [owner('tvdb-series-341', 'Heat'), owner('tmdb-tv-341', 'Heat')]
)

describe('queued art services', () => {
  test('store nothing for a foreign owner', async () => {
    stubFetch({})
    const previous = process.env.TMDB_API_KEY
    process.env.TMDB_API_KEY = 'test'
    const calls = [
      fetchTvdbSeriesArtworks(
        task({ anime_id: 32281, tvdb_id: 341 }),
        undefined,
        foreign
      ),
      fetchTvdbEpisodes(
        task({ animeId: 32281, tvdbId: 341 }),
        undefined,
        foreign
      ),
      fetchTmdbImages(
        task({ animeId: 32281, tmdbId: 341 }),
        undefined,
        foreign
      ),
    ]
    // `rejects` in Bun 1.4 blocks on one promise, so the others would reject
    // unhandled: settle them all first.
    for (const outcome of await Promise.allSettled(calls))
      expect(outcome).toMatchObject({
        status: 'rejected',
        reason: expect.any(SkippedTaskError),
      })
    process.env.TMDB_API_KEY = previous ?? ''
    expect(urls).toEqual([])
  })

  test('a movie fetches movie art and keeps its movie types', async () => {
    stubFetch({
      data: {
        genres: [{ name: 'Animation' }],
        artworks: [{ type: 15, image: 'https://a/bg.jpg', language: 'eng' }],
      },
    })
    const gate = gateOf([movie], [owner('tvdb-movie-7', 'Your Name')])
    const input = task({ anime_id: 32281, tvdb_id: 7, type: 'Movie' })
    const raw = await fetchTvdbSeriesArtworks(input, undefined, gate)
    expect(urls[0]).toContain('/movies/7/extended')
    expect(processTvdbSeriesArtworks(raw, input)).toMatchObject({
      artworks: [{ mediaType: 'background' }],
    })
  })

  test('a movie id gives no series episodes', async () => {
    stubFetch({})
    const gate = gateOf([movie], [owner('tvdb-movie-7', 'Your Name')])
    await expect(
      fetchTvdbEpisodes(task({ animeId: 32281, tvdbId: 7 }), undefined, gate)
    ).rejects.toThrow('movie_has_no_episodes')
    expect(urls).toEqual([])
  })

  test('TMDB is read only in the confirmed kind', async () => {
    stubFetch({ id: 7 })
    const previous = process.env.TMDB_API_KEY
    process.env.TMDB_API_KEY = 'test'
    const gate = gateOf([movie], [owner('tmdb-movie-7', 'Your Name')])
    await fetchTmdbImages(task({ animeId: 32281, tmdbId: 7 }), undefined, gate)
    process.env.TMDB_API_KEY = previous ?? ''
    expect(urls.length).toBeGreaterThan(0)
    expect(urls.every((url) => url.includes('/movie/7'))).toBe(true)
  })
})
