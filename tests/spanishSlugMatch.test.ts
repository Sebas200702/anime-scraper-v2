import { describe, expect, test } from 'bun:test'
import {
  normalizeTitle,
  pickSeries,
} from '../src/libs/video-providers/spanish-slug-match.js'

const c = (slug: string, title: string, year?: number) => ({
  slug,
  title,
  year,
})

describe('normalizeTitle', () => {
  test('strips tags, entities and punctuation, lowercases', () => {
    expect(normalizeTitle('<b>Sousou no Frieren</b>: Re&amp;Zero!')).toBe(
      'sousou no frieren re zero'
    )
  })
})

describe('pickSeries', () => {
  test('exact normalized title', () => {
    const list = [c('a', 'Naruto Shippuden'), c('b', 'Naruto')]
    expect(pickSeries(list, { title: 'naruto!' })).toBe('b')
  })

  test('exact synonym', () => {
    const list = [c('fr', 'Frieren: Beyond Journey’s End'), c('x', 'Other')]
    expect(
      pickSeries(list, {
        title: 'Sousou no Frieren',
        synonyms: ['Frieren: Beyond Journey’s End'],
      })
    ).toBe('fr')
  })

  test('accents and punctuation are normalized', () => {
    expect(
      pickSeries([c('pk', 'Pokémon: Los Viajes')], {
        title: 'Pokemon Los Viajes',
      })
    ).toBe('pk')
  })

  test('reordered words match (word-set)', () => {
    expect(
      pickSeries([c('k', 'Kimetsu no Yaiba Demon Slayer')], {
        title: 'Demon Slayer Kimetsu no Yaiba',
      })
    ).toBe('k')
  })

  test('season mismatch is rejected', () => {
    const list = [c('s2', 'Jujutsu Kaisen 2nd Season')]
    expect(pickSeries(list, { title: 'Jujutsu Kaisen' })).toBeNull()
    expect(pickSeries(list, { title: 'Jujutsu Kaisen Season 2' })).toBe('s2')
    expect(
      pickSeries([c('s1', 'Jujutsu Kaisen')], {
        title: 'Jujutsu Kaisen Season 2',
      })
    ).toBeNull()
    expect(
      pickSeries([c('s3', 'Overlord III')], { title: 'Overlord Temporada 3' })
    ).toBe('s3')
  })

  test('special / movie entries are rejected unless the lookup is one', () => {
    const list = [
      c('ova', 'Sousou no Frieren OVA'),
      c('movie', 'Sousou no Frieren Película'),
    ]
    expect(pickSeries(list, { title: 'Sousou no Frieren' })).toBeNull()
    expect(pickSeries(list, { title: 'Sousou no Frieren OVA' })).toBe('ova')
    expect(pickSeries(list, { title: 'Sousou no Frieren Movie' })).toBe('movie')
    expect(pickSeries(list, { title: 'Sousou no Frieren la Película' })).toBe(
      'movie'
    )
  })

  test('ambiguous equally good candidates resolve to null', () => {
    const list = [c('a', 'Digimon Adventure'), c('b', 'Digimon  Adventure!')]
    expect(pickSeries(list, { title: 'Digimon Adventure' })).toBeNull()
  })

  test('year breaks a tie only when it singles one out', () => {
    const list = [c('old', 'Shaman King', 2001), c('new', 'Shaman King', 2021)]
    expect(pickSeries(list, { title: 'Shaman King', year: 2021 })).toBe('new')
    expect(pickSeries(list, { title: 'Shaman King', year: 2010 })).toBeNull()
  })

  test('no usable lookup or no hit gives null', () => {
    expect(pickSeries([c('a', 'Naruto')], {})).toBeNull()
    expect(pickSeries([c('a', 'Naruto')], { title: 'Bleach' })).toBeNull()
    expect(pickSeries([], { title: 'Bleach' })).toBeNull()
  })
  test('synonyms never override or cancel the title match (Saint Seiya)', () => {
    const list = [
      c('saint-seiya', 'Saint Seiya'),
      c(
        'saint-seiya-knights-of-the-zodiac',
        'Saint Seiya: Knights of the Zodiac'
      ),
      c('saint-seiya-omega', 'Saint Seiya Omega'),
    ]
    const synonyms = [
      'Saint Seiya: Knights of the Zodiac',
      'Knights of the Zodiac',
      'Caballeros del Zodiaco',
    ]
    expect(pickSeries(list, { title: 'Saint Seiya' })).toBe('saint-seiya')
    expect(pickSeries(list, { title: 'Saint Seiya', synonyms })).toBe(
      'saint-seiya'
    )
  })

  test('synonyms still match when the title has no hit', () => {
    const list = [c('fr', 'Frieren'), c('x', 'Other')]
    expect(
      pickSeries(list, { title: 'Sousou no Frieren', synonyms: ['Frieren'] })
    ).toBe('fr')
  })

  test('synonym exact beats a title word-set match (probes A, E)', () => {
    expect(
      pickSeries([c('x', 'Yaiba Kimetsu no'), c('y', 'Demon Slayer')], {
        title: 'Kimetsu no Yaiba',
        synonyms: ['Demon Slayer'],
      })
    ).toBe('y')
    expect(
      pickSeries([c('x', 'Ataque Titanes'), c('y', 'Shingeki no Kyojin')], {
        title: 'Titanes Ataque',
        synonyms: ['Shingeki no Kyojin'],
      })
    ).toBe('y')
  })

  test('a lone title hit with a clashing year falls through (probes B, C)', () => {
    const syn = ['Saint Seiya: Knights of the Zodiac']
    const dated = [
      c('x', 'Saint Seiya', 1986),
      c('y', 'Saint Seiya: Knights of the Zodiac', 2019),
    ]
    expect(
      pickSeries(dated, { title: 'Saint Seiya', synonyms: syn, year: 2019 })
    ).toBe('y')
    expect(
      pickSeries(dated, { title: 'Saint Seiya', synonyms: syn, year: 1986 })
    ).toBe('x')
    const undated = [
      c('x', 'Saint Seiya'),
      c('y', 'Saint Seiya: Knights of the Zodiac'),
    ]
    expect(pickSeries(undated, { title: 'Saint Seiya', synonyms: syn })).toBe(
      'x'
    )
  })

  test('base title wins over season / movie synonyms (probes G, H)', () => {
    expect(
      pickSeries([c('x', 'Re Zero'), c('y', 'Re Zero 2nd Season')], {
        title: 'Re Zero',
        synonyms: ['Re:Zero 2nd Season'],
      })
    ).toBe('x')
    expect(
      pickSeries([c('x', 'Naruto'), c('y', 'Naruto Movie')], {
        title: 'Naruto',
        synonyms: ['Naruto Movie'],
      })
    ).toBe('x')
  })

  test('ambiguous synonym-only hits stay null', () => {
    const list = [c('a', 'Foo Bar'), c('b', 'Foo Bar!')]
    expect(
      pickSeries(list, { title: 'Nothing', synonyms: ['Foo Bar'] })
    ).toBeNull()
  })
})
