import { describe, expect, test } from 'bun:test'
import { findCause } from '../../src/libs/images/foreignArtwork/cause.js'
import type {
  AnimeInfo,
  Owner,
} from '../../src/libs/images/foreignArtwork/types.js'

const anime: AnimeInfo = {
  malId: 1,
  title: 'Your Name.',
  titleEnglish: null,
  titleJapanese: null,
  synonyms: [],
  type: 'Movie',
  year: 2016,
  members: 1,
  refTvdbId: null,
}

const owner: Owner = {
  provider: 'tvdb',
  kind: 'movie',
  id: 341,
  names: ['Call Me by Your Name'],
  year: 2017,
  endYear: null,
  genres: ['Drama'],
  language: 'eng',
  malIds: [],
  links: {},
}

const base = {
  anime,
  owner,
  twinMatches: false,
  anizipId: null,
  fromTvdbOwner: false,
  staleId: false,
}

describe('findCause', () => {
  test('the other namespace being the anime proves a kind mix', () => {
    expect(findCause({ ...base, twinMatches: true })).toEqual({
      cause: 'namespace-mix',
      proven: true,
    })
  })

  test('ani.zip answering that id is proven', () => {
    expect(findCause({ ...base, anizipId: 341 })).toEqual({
      cause: 'anizip-id',
      proven: true,
    })
  })

  test('the old contain-and-year matcher is inferred', () => {
    expect(findCause(base)).toEqual({
      cause: 'title-containment',
      proven: false,
    })
  })

  test('a tmdb id linked by a foreign tvdb title is proven', () => {
    expect(
      findCause({
        ...base,
        owner: { ...owner, provider: 'tmdb' },
        fromTvdbOwner: true,
      })
    ).toEqual({ cause: 'tmdb-from-wrong-tvdb-id', proven: true })
  })

  test('falls back to stale art, live action or other', () => {
    const unrelated = { ...owner, names: ['Zed'] }
    expect(findCause({ ...base, owner: unrelated, staleId: true }).cause).toBe(
      'stale-earlier-id'
    )
    expect(findCause({ ...base, owner: unrelated }).cause).toBe(
      'live-action-accepted'
    )
    expect(
      findCause({
        ...base,
        owner: { ...unrelated, genres: ['Animation'] },
      }).cause
    ).toBe('other')
  })
})
