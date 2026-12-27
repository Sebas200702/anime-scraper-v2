import { describe, expect, test } from 'bun:test'
import type { AtArtist } from '../../src/libs/images/artists/animethemes.js'
import { matchArtists } from '../../src/libs/images/artists/match.js'
import { artistKind, nameKey } from '../../src/libs/images/artists/names.js'

const at = (over: Partial<AtArtist>): AtArtist => ({
  id: 1,
  slug: 'a',
  names: ['Kumi Koda'],
  animeIds: [10],
  titles: ['Song'],
  malPeople: [],
  anilist: [],
  anidb: [],
  ann: [],
  image: 'https://a.example/large.avif',
  ...over,
})
const ours = (over: object = {}) => ({
  id: 1,
  name: 'Kumi Koda (倖田來未)',
  malId: null as number | null,
  animeIds: [10],
  titles: ['Song'],
  ...over,
})

describe('names', () => {
  test('ignores order, parentheses, macrons and long vowels', () => {
    expect(nameKey('Satō, Rina (佐藤利奈)')).toBe(nameKey('Rina Satou'))
  })
  test('classifies composite and unreal names', () => {
    expect(artistKind('???')).toBe('placeholder')
    expect(artistKind('Lala (CV: Rina)')).toBe('character_cv')
    expect(artistKind('A feat. B')).toBe('feat')
    expect(artistKind('A & B')).toBe('multi')
    expect(artistKind('Aimer')).toBe('single')
  })
})

describe('matchArtists', () => {
  test('proves by name plus shared anime', () => {
    const m = matchArtists([ours()], [at({})])
    expect(m.get(1)).toEqual({ status: 'proven', at: 1, via: 'name+work' })
  })
  test('rejects a name without a shared anime', () => {
    const m = matchArtists([ours({ animeIds: [99] })], [at({})])
    expect(m.get(1)?.status).toBe('name-only')
  })
  test('rejects two candidates as ambiguous', () => {
    const m = matchArtists([ours()], [at({}), at({ id: 2 })])
    expect(m.get(1)?.status).toBe('ambiguous')
  })
  test('rejects when the MAL ids disagree', () => {
    const m = matchArtists([ours({ malId: 5 })], [at({ malPeople: [6] })])
    expect(m.get(1)?.status).toBe('disagree')
  })
  test('proves by MAL id when the name differs', () => {
    const m = matchArtists(
      [ours({ name: 'Other', malId: 6 })],
      [at({ malPeople: [6] })]
    )
    expect(m.get(1)).toEqual({ status: 'proven', at: 1, via: 'mal_id' })
  })
})
