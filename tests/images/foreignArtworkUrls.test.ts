import { describe, expect, test } from 'bun:test'
import { parseArtworkUrl } from '../../src/libs/images/foreignArtwork/urls.js'

const tvdb = (path: string) =>
  parseArtworkUrl(`https://artworks.thetvdb.com/banners/${path}`)

describe('parseArtworkUrl', () => {
  test('reads the kind and id of v4 and legacy paths', () => {
    expect(tvdb('v4/movie/341/clearlogo/66fd.png')).toMatchObject({
      kind: 'movie',
      id: 341,
    })
    expect(tvdb('movies/341/posters/341.jpg')).toMatchObject({
      kind: 'movie',
      id: 341,
    })
    expect(tvdb('v4/series/76885/posters/a1.jpg')).toMatchObject({
      kind: 'series',
      id: 76885,
    })
    expect(tvdb('series/103941/episodes/5f5c.jpg')).toMatchObject({
      kind: 'series',
      id: 103941,
    })
    expect(tvdb('fanart/original/76703-10.jpg')).toMatchObject({
      kind: 'series',
      id: 76703,
    })
    expect(tvdb('graphical/76703-g12.jpg')).toMatchObject({ id: 76703 })
    expect(tvdb('posters/76703-1.jpg')).toMatchObject({ id: 76703 })
    expect(tvdb('seasons/76703-1-2.jpg')).toMatchObject({ id: 76703 })
    expect(tvdb('episodes/100161/1863241.jpg')).toMatchObject({
      kind: 'series',
      id: 100161,
    })
  })

  test('marks ids that need the artwork list as guesses', () => {
    expect(tvdb('text/88131.jpg')).toMatchObject({ kind: 'guess', id: 88131 })
    expect(tvdb('posters/88131.jpg')).toMatchObject({ kind: 'guess' })
  })

  test('keeps season and episode ids apart from series ids', () => {
    expect(tvdb('v4/season/55/posters/a.jpg')).toMatchObject({
      kind: 'season',
      id: 55,
    })
    expect(tvdb('v4/episode/99/screencap/a.jpg')).toMatchObject({
      kind: 'episode',
      id: 99,
    })
  })

  test('gives TMDB images by file path, whatever the size', () => {
    expect(parseArtworkUrl('https://image.tmdb.org/t/p/w1280/abc.jpg')).toEqual(
      { provider: 'tmdb', path: '/abc.jpg' }
    )
  })
})
