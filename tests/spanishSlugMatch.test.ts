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
})
