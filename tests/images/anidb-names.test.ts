import { describe, expect, test } from 'bun:test'
import { matchCast } from '../../src/libs/images/anidb/match.js'
import {
  looseNameKey,
  strictNameKey,
} from '../../src/libs/images/anidb/names.js'

describe('name keys', () => {
  test('order-insensitive: "Family, Given" equals "Given Family"', () => {
    expect(strictNameKey('Shichijou, Aria')).toBe(
      strictNameKey('Aria Shichijou')
    )
  })
  test('case, punctuation and diacritics are folded', () => {
    expect(strictNameKey("L'Arc-en-Ciel")).toBe(strictNameKey('l arc en ciel'))
    expect(strictNameKey('Ōtsutsuki')).toBe(strictNameKey('otsutsuki'))
  })
  test('loose key collapses long vowels, strict does not', () => {
    expect(strictNameKey('Yuuki')).not.toBe(strictNameKey('Yuki'))
    expect(looseNameKey('Yuuki')).toBe(looseNameKey('Yuki'))
    expect(looseNameKey('Ootsutsuki')).toBe(looseNameKey('Otsutsuki'))
  })
  test('names without latin letters produce no key', () => {
    expect(strictNameKey('七条 アリア')).toBe('')
  })
})

const ours = (id: number, name: string) => ({ characterId: id, name })
const theirs = (id: number, name: string, picture?: string) => ({
  id,
  name,
  picture,
  type: 'main character in',
})

describe('matchCast', () => {
  test('unique match in cast', () => {
    const r = matchCast(
      [ours(1, 'Shichijou, Aria'), ours(2, 'Mitsuba, Mutsumi')],
      [theirs(10, 'Aria Shichijou', 'a.jpg')]
    )
    expect(r.matches).toEqual([
      { characterId: 1, anidbId: 10, picture: 'a.jpg' },
    ])
    expect(r.ambiguous).toBe(0)
  })
  test('ambiguity on our side is rejected', () => {
    const r = matchCast(
      [ours(1, 'Doe, John'), ours(2, 'John Doe')],
      [theirs(10, 'John Doe', 'a.jpg')]
    )
    expect(r.matches).toEqual([])
    expect(r.ambiguous).toBe(1)
  })
  test('ambiguity on the AniDB side is rejected', () => {
    const r = matchCast(
      [ours(1, 'John Doe')],
      [theirs(10, 'Doe John', 'a.jpg'), theirs(11, 'John Doe', 'b.jpg')]
    )
    expect(r.matches).toEqual([])
    expect(r.ambiguous).toBe(1)
  })
  test('loose tier matches long-vowel variants', () => {
    const r = matchCast(
      [ours(1, 'Yuki, Nagato')],
      [theirs(10, 'Nagato Yuuki', 'a.jpg')]
    )
    expect(r.matches).toHaveLength(1)
  })
  test('characters outside the cast never match', () => {
    const r = matchCast([ours(1, 'Aria')], [theirs(10, 'Mutsumi', 'a.jpg')])
    expect(r.matches).toEqual([])
  })
  test('matched character without picture is counted and skipped', () => {
    const r = matchCast([ours(1, 'Aria')], [theirs(10, 'Aria')])
    expect(r.matches).toEqual([])
    expect(r.noPicture).toBe(1)
  })
  test('same character with several roles counts once', () => {
    const r = matchCast(
      [ours(1, 'Aria'), ours(1, 'Aria')],
      [theirs(10, 'Aria', 'a.jpg')]
    )
    expect(r.matches).toHaveLength(1)
  })
})
