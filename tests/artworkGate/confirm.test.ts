import { describe, expect, test } from 'bun:test'
import { confirmRemoteTmdbIds } from '../../src/libs/artworkGate/confirmPairs.js'
import {
  confirmIds,
  confirmImages,
} from '../../src/libs/images/anizip/confirm.js'
import type { NewMedia } from '../../src/types/index.js'
import { anime, gateOf, owner } from './fixtures.js'

const bebop = { anime: anime(1, 'Cowboy Bebop'), related: [] }
const gate = () =>
  gateOf(
    [bebop],
    [
      owner('tvdb-series-76885', 'Cowboy Bebop'),
      owner('tvdb-series-367234', 'Cowboy Bebop', {
        year: 2021,
        genres: ['Drama'],
      }),
      owner('tmdb-movie-30991', 'Cowboy Bebop'),
      owner('tmdb-tv-30991', 'Heat'),
    ]
  )
const image = (src: string) => ({ src, mediaType: 'poster' }) as NewMedia
const tvdb = 'https://artworks.thetvdb.com/banners'

describe('ani.zip confirmation', () => {
  test('keeps an image only when the title in its URL is confirmed', async () => {
    const result = await confirmImages(
      gate(),
      1,
      [
        image(`${tvdb}/v4/series/76885/posters/a.jpg`),
        image(`${tvdb}/v4/series/367234/posters/b.jpg`),
      ],
      { thetvdb_id: 367234 }
    )
    expect(result.items.map((i) => i.src)).toEqual([
      `${tvdb}/v4/series/76885/posters/a.jpg`,
    ])
    expect(result.rejected).toBe(1)
  })

  test('falls back to the mapping id when the URL names no title', async () => {
    const images = [image('https://cdn.example.com/a.jpg')]
    const kept = await confirmImages(gate(), 1, images, { thetvdb_id: 76885 })
    expect(kept.rejected).toBe(0)
    const none = await confirmImages(gate(), 1, images, {})
    expect(none).toEqual({ items: [], rejected: 1 })
  })

  test('keeps a TMDB image only when the confirmed title lists it', async () => {
    const listed = gateOf(
      [bebop],
      [owner('tmdb-tv-30991', 'Cowboy Bebop', { files: ['/a.jpg'] })]
    )
    const tmdb = 'https://image.tmdb.org/t/p/original'
    const result = await confirmImages(
      listed,
      1,
      [image(`${tmdb}/a.jpg`), image(`${tmdb}/b.jpg`)],
      { themoviedb_id: 30991 }
    )
    expect(result.items.map((i) => i.src)).toEqual([`${tmdb}/a.jpg`])
    expect(result.rejected).toBe(1)
  })

  test('nulls the ids the gate does not confirm', async () => {
    expect(
      await confirmIds(gate(), 1, { tvdbId: 367234, tmdbId: 30991 })
    ).toEqual({ tvdbId: null, tmdbId: 30991 })
  })
})

describe('TMDB ids from TVDB remote ids', () => {
  test('are kept only when confirmed in the kind of the record', async () => {
    const pairs = [{ animeId: 1, tmdbId: 30991, type: 'TV' }]
    expect(await confirmRemoteTmdbIds(gate(), pairs)).toEqual([])
    expect(
      await confirmRemoteTmdbIds(gate(), [{ ...pairs[0]!, type: 'Movie' }])
    ).toEqual([{ animeId: 1, tmdbId: 30991 }])
  })
})
