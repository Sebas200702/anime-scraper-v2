import { describe, expect, test } from 'bun:test'
import { judge } from '../../src/libs/images/foreignArtwork/identity.js'
import type {
  AnimeInfo,
  Owner,
} from '../../src/libs/images/foreignArtwork/types.js'

const anime = (over: Partial<AnimeInfo> = {}): AnimeInfo => ({
  malId: 32281,
  title: 'Kimi no Na wa.',
  titleEnglish: 'Your Name.',
  titleJapanese: '君の名は。',
  synonyms: [],
  type: 'Movie',
  year: 2016,
  members: 1,
  refTvdbId: null,
  ...over,
})

const owner = (over: Partial<Owner> = {}): Owner => ({
  provider: 'tvdb',
  kind: 'movie',
  id: 1,
  names: ['Your Name.'],
  year: 2016,
  endYear: null,
  genres: ['Animation'],
  language: 'jpn',
  malIds: [],
  links: {},
  ...over,
})

const liveAction = owner({
  names: ['Call Me by Your Name'],
  year: 2017,
  genres: ['Drama', 'Romance'],
  language: 'eng',
})

describe('judge', () => {
  const tv = (title: string, year = 2013) =>
    anime({
      title,
      titleEnglish: null,
      titleJapanese: null,
      type: 'TV',
      year,
    })

  test('same title, year and animated is a match', () => {
    expect(judge(anime(), owner(), []).verdict).toBe('match')
  })

  test('containment is not evidence: live action is foreign', () => {
    expect(judge(anime(), liveAction, [])).toMatchObject({
      verdict: 'foreign',
      reason: 'live-action',
    })
  })

  test('an animated title that only contains the name is not a match', () => {
    const other = owner({ names: ['Tell Me Your Name Again Tomorrow'] })
    expect(judge(anime(), other, []).verdict).toBe('foreign')
  })

  test('a season suffix belongs to the series of the franchise', () => {
    const season = anime({
      title: 'Mob Psycho 100 II',
      titleEnglish: 'Mob Psycho 100 Season 2',
      titleJapanese: null,
      type: 'TV',
      year: 2019,
    })
    const series = owner({
      kind: 'series',
      names: ['Mob Psycho 100'],
      year: 2016,
      endYear: 2022,
    })
    expect(judge(season, series, []).verdict).toBe('franchise')
  })

  test('a related anime that matches the owner makes it franchise', () => {
    const sequel = anime({
      title: 'Zoku Owarimonogatari',
      titleEnglish: null,
      titleJapanese: null,
      type: 'TV',
      year: 2019,
    })
    const root = anime({
      malId: 5081,
      title: 'Bakemonogatari',
      titleEnglish: null,
      titleJapanese: null,
      type: 'TV',
      year: 2009,
    })
    const series = owner({
      kind: 'series',
      names: ['Bakemonogatari'],
      year: 2009,
    })
    expect(judge(sequel, series, [root]).verdict).toBe('franchise')
    expect(judge(sequel, series, []).verdict).toBe('foreign')
  })

  test('the curated series mapping confirms a differently named series', () => {
    const entry = anime({ type: 'TV', refTvdbId: 9 })
    const series = owner({ kind: 'series', id: 9, names: ['Other name'] })
    expect(judge(entry, series, []).verdict).toBe('franchise')
  })

  test('a same-titled series far apart in years is a year gap', () => {
    const old = owner({ kind: 'series', year: 1991 })
    expect(judge(tv('Your Name.', 2016), old, [])).toMatchObject({
      verdict: 'foreign',
      reason: 'year-gap',
    })
  })

  test('not enough evidence stays in review', () => {
    expect(judge(anime(), owner({ names: [] }), []).verdict).toBe('review')
    expect(
      judge(anime(), owner({ genres: [], names: ['Kimi no Na'] }), []).verdict
    ).toBe('review')
    expect(judge(anime(), owner({ genres: ['Drama'] }), []).verdict).toBe(
      'review'
    )
  })

  test('a year in parentheses is not part of the title', () => {
    const oz = owner({ kind: 'series', names: ['Oz (1992)'], year: 1992 })
    expect(judge(tv('OZ', 1992), oz, []).verdict).toBe('match')
  })

  test('a spin-off that opens with the title stays in review', () => {
    const drama = owner({
      kind: 'series',
      names: ['Shingeki no Kyojin : Picture drama'],
      year: 2013,
    })
    expect(judge(tv('Shingeki no Kyojin'), drama, []).verdict).toBe('review')
  })

  test('a sibling sharing the main title stays in review', () => {
    const special = owner({
      names: ['Girls und Panzer: Arisu War', 'Girls & Panzer: Arisu War'],
      year: 2016,
    })
    const movie = anime({
      title: 'Girls & Panzer Movie',
      titleEnglish: null,
      titleJapanese: null,
      year: 2015,
    })
    expect(judge(movie, special, []).verdict).toBe('review')
  })

  test('a Japanese title without the genre that extends it is review', () => {
    const series = owner({
      kind: 'series',
      names: ['みんな集まれ!ファルコム学園'],
      year: 2014,
      genres: ['Comedy'],
      language: 'ja',
    })
    const sequel = anime({
      title: 'Minna Atsumare! Falcom Gakuen SC',
      titleEnglish: null,
      titleJapanese: 'みんな集まれ!ファルコム学園SC',
      type: 'TV',
      year: 2015,
    })
    expect(judge(sequel, series, []).verdict).toBe('review')
  })

  test('a same-titled movie years apart is review, not foreign', () => {
    expect(judge(anime(), owner({ year: 2009 }), []).verdict).toBe('review')
  })
})

describe('a title without genres', () => {
  const tosca = anime({
    malId: 48969,
    title: 'Tosca',
    titleEnglish: null,
    titleJapanese: null,
    type: 'TV',
    year: 2021,
  })
  const bare = owner({
    kind: 'series',
    id: 59635,
    names: ['Tosca'],
    year: 2021,
    genres: [],
  })

  test('is not a match on title and year alone', () => {
    expect(judge(tosca, bare, []).verdict).toBe('review')
  })

  test('is a match when something shows it is animation', () => {
    expect(judge(tosca, { ...bare, malIds: [1] }, []).verdict).toBe('match')
    expect(judge(tosca, { ...bare, links: { anidb: '1' } }, []).verdict).toBe(
      'match'
    )
  })

  test('a curated reference id is never proof of animation', () => {
    const curated = { ...tosca, refTvdbId: 59635 }
    expect(judge(curated, bare, []).verdict).toBe('review')
    const other = { ...bare, names: ['The Dark Side of Modern Love'] }
    expect(judge(curated, other, []).verdict).toBe('review')
    const season = { ...tosca, malId: 1, title: 'Tosca Encore' }
    expect(judge(season, other, [curated]).verdict).toBe('review')
  })

  test('a curated series with animation keeps a differently named season', () => {
    const curated = { ...tosca, refTvdbId: 59635 }
    const series = { ...bare, names: ['Other name'], genres: ['Animation'] }
    expect(judge(curated, series, []).verdict).toBe('franchise')
    expect(judge(curated, { ...series, genres: ['Drama'] }, []).verdict).toBe(
      'foreign'
    )
  })

  test('does not word a doubt as one a reference mapping may settle', () => {
    const elsewhere = { ...bare, names: ['Heat'] }
    for (const judged of [judge(tosca, bare, []), judge(tosca, elsewhere, [])])
      expect(judged.evidence.startsWith('no genres,')).toBe(false)
  })

  test('is not a franchise on a name alone', () => {
    const season = { ...tosca, title: 'Tosca 2nd Season', year: 2022 }
    expect(judge(season, bare, []).verdict).toBe('review')
  })
})
