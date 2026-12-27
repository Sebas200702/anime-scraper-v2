/** When a name alone may link an AniList character to a row of the cast. */
import { describe, expect, test } from 'bun:test'
import {
  type CastCandidate,
  type CastMember,
  matchCastCharacters,
} from '../src/utils/anilistCast.js'

const row = (
  characterId: number,
  name: string,
  more: Partial<CastMember> = {}
): CastMember => ({ characterId, name, anilistId: null, ...more })

const link = (candidates: CastCandidate[], cast: CastMember[]) =>
  matchCastCharacters(candidates, cast).get(candidates[0]!.anilistId)

const rider: CastCandidate = { anilistId: 10, name: 'Rider' }

describe('a one-word name', () => {
  test('links when it is unique on both sides', () => {
    expect(link([rider], [row(1, 'Rider'), row(2, 'Saber')])).toBe(1)
  })

  test('another AniList character with it, also as alternative', () => {
    const other = {
      anilistId: 11,
      name: 'Iskandar',
      alternativeNames: ['Rider'],
    }
    expect(link([rider, other], [row(1, 'Rider')])).toBeNull()
  })

  test('another row of ours with it, also as nickname', () => {
    const cast = [row(1, 'Rider'), row(2, 'Medusa', { otherNames: ['Rider'] })]
    expect(link([rider], cast)).toBeNull()
  })

  test('a row already linked by id still counts', () => {
    const cast = [row(1, 'Rider'), row(2, 'Rider', { anilistId: 99 })]
    expect(link([rider], cast)).toBeNull()
  })

  test('the gender of the biography contradicts', () => {
    const cast = [row(1, 'Rider', { gender: 'Female' })]
    expect(link([{ ...rider, gender: 'Male' }], cast)).toBeNull()
    expect(link([{ ...rider, gender: 'Female' }], cast)).toBe(1)
    expect(link([rider], cast)).toBe(1)
  })

  test('both native names exist and differ', () => {
    const cast = [row(1, 'Rider', { nativeName: 'ライダー' })]
    expect(link([{ ...rider, nativeName: '騎手' }], cast)).toBeNull()
    expect(link([{ ...rider, nativeName: ' ライダー ' }], cast)).toBe(1)
    expect(link([rider], cast)).toBe(1)
  })

  test('Wikidata gives the row another AniList id', () => {
    expect(
      link([rider], [row(1, 'Rider', { knownAnilistIds: [12] })])
    ).toBeNull()
    expect(link([rider], [row(1, 'Rider', { knownAnilistIds: [10] })])).toBe(1)
  })

  test('a link by id stays whatever the names say', () => {
    const cast = [row(1, 'Rider', { anilistId: 10 }), row(2, 'Rider')]
    expect(link([rider], cast)).toBe(1)
  })
})

describe('the refused list', () => {
  test('a dropped link does not come back by name', () => {
    const rin = { anilistId: 3144, name: 'Kaoru Saionji' }
    const cast = [row(3144, 'Saionji, Kaoru')]
    expect(matchCastCharacters([rin], cast, new Set()).get(3144)).toBe(3144)
    expect(
      matchCastCharacters([rin], cast, new Set(['3144:3144'])).get(3144)
    ).toBeNull()
  })
})
