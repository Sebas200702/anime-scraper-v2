import { describe, expect, test } from 'bun:test'
import {
  tmdbRemoteId,
  tvdbExtendedUrl,
} from '../../src/libs/artworkGate/remoteTmdb.js'

describe('TMDB id from TVDB remote ids', () => {
  test('a movie reads the TVDB movie record, a show the series one', () => {
    expect(tvdbExtendedUrl(341, 'Movie')).toEndWith('/movies/341/extended')
    expect(tvdbExtendedUrl(341, 'TV')).toEndWith('/series/341/extended')
  })

  test('takes the TheMovieDB.com title id only', () => {
    expect(
      tmdbRemoteId([
        { sourceName: 'TheMovieDB.com Person', id: '1' },
        { sourceName: 'TheMovieDB.com', id: '372058' },
      ])
    ).toBe(372058)
    expect(tmdbRemoteId([{ sourceName: 'IMDB', id: 'tt1' }])).toBeNull()
  })
})
