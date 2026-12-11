import { describe, expect, it } from 'bun:test'
import { matchAnimeStaff } from '../../src/libs/images/anilist/matchAnimeStaff.js'
import { pairVoiceActors } from '../../src/libs/images/anilist/matchVoiceActors.js'
import {
  languageKey,
  nameKeys,
  normalizeName,
} from '../../src/libs/images/anilist/names.js'
import { StaffMappingBook } from '../../src/libs/images/anilist/staffMapping.js'

const va = (
  id: number,
  full: string,
  language: string,
  alt: string[] = []
) => ({
  id,
  names: [full, ...alt],
  image: `https://s4.anilist.co/file/anilistcdn/staff/large/n${id}.png`,
  language,
})

describe('name normalization', () => {
  it('treats "Family, Given" and "Given Family" as the same token set', () => {
    expect(normalizeName('Seki, Tomokazu')).toBe(normalizeName('Tomokazu Seki'))
  })

  it('ignores case, diacritics and punctuation, keeps CJK', () => {
    expect(normalizeName('Valença, Carol')).toBe(normalizeName('carol valenca'))
    expect(normalizeName('花澤 香菜')).toBe(normalizeName('香菜 花澤'))
  })

  it('returns an empty key for blank input', () => {
    expect(normalizeName(' , ')).toBe('')
  })

  it('adds keys for text outside and inside parentheses', () => {
    const keys = nameKeys(['Mayumi Abe (阿部真弓)'])
    expect(keys.has(normalizeName('Mayumi Abe'))).toBe(true)
    expect(keys.has(normalizeName('阿部真弓'))).toBe(true)
  })

  it('reduces languages to a comparable base', () => {
    expect(languageKey('Portuguese (BR)')).toBe('portuguese')
    expect(languageKey('Spanish (Latin America)')).toBe(languageKey('Spanish'))
    expect(languageKey(null)).toBe('')
  })
})

describe('voice actor pairing', () => {
  const ours = (staffId: number, language: string, names: string[]) => ({
    characterId: 1,
    staffId,
    language,
    names,
  })

  it('accepts an exact normalized name match', () => {
    const { matches } = pairVoiceActors(
      [ours(10, 'Japanese', ['Tanaka, Mayumi'])],
      [va(1, 'Mayumi Tanaka', 'Japanese'), va(2, 'Other Person', 'Japanese')]
    )
    expect(matches).toEqual([
      expect.objectContaining({ staffId: 10, anilistStaffId: 1, rule: 'name' }),
    ])
  })

  it('matches through staff_alternative_name', () => {
    const { matches } = pairVoiceActors(
      [ours(10, 'Japanese', ['Seki, Tomokazu', '関智一'])],
      [
        va(5, 'Tomokazu Sekii', 'Japanese', ['関智一']),
        va(6, 'Zed', 'Japanese'),
      ]
    )
    expect(matches[0]?.anilistStaffId).toBe(5)
  })

  it('accepts the unique candidate for a language when names differ', () => {
    const { matches } = pairVoiceActors(
      [ours(10, 'English', ['Kobayashi, Yuusuke'])],
      [va(9, 'Yusuke Kobayashi', 'English'), va(3, 'Ja Guy', 'Japanese')]
    )
    expect(matches[0]).toMatchObject({
      anilistStaffId: 9,
      rule: 'unique-language',
    })
  })

  it('rejects a language-unique candidate when we have two staff for that language', () => {
    const result = pairVoiceActors(
      [ours(10, 'English', ['A Aa']), ours(11, 'English', ['B Bb'])],
      [va(9, 'Totally Different', 'English')]
    )
    expect(result.matches).toHaveLength(0)
    expect(result.ambiguous.length).toBeGreaterThan(0)
  })

  it('rejects when several candidates exist and none matches by name', () => {
    const result = pairVoiceActors(
      [ours(10, 'Japanese', ['Nobody, Known'])],
      [va(1, 'A One', 'Japanese'), va(2, 'B Two', 'Japanese')]
    )
    expect(result.matches).toHaveLength(0)
    expect(result.ambiguous[0]).toMatchObject({ staffId: 10 })
  })

  it('reports ambiguity when two candidates share the name', () => {
    const result = pairVoiceActors(
      [ours(10, 'Japanese', ['Same, Name'])],
      [va(1, 'Name Same', 'Japanese'), va(2, 'Same Name', 'Japanese')]
    )
    expect(result.matches).toHaveLength(0)
    expect(result.ambiguous[0]?.candidates.sort()).toEqual([1, 2])
  })

  it('ignores candidates of other languages and returns nothing without any', () => {
    const result = pairVoiceActors(
      [ours(10, 'French', ['Seki, Tomokazu'])],
      [va(1, 'Tomokazu Seki', 'Japanese')]
    )
    expect(result.matches).toHaveLength(0)
    expect(result.ambiguous).toHaveLength(0)
  })
})

describe('anime staff matching', () => {
  const node = (id: number, full: string, alt: string[] = []) => ({
    id,
    names: [full, ...alt],
    image: null,
  })

  it('accepts a unique name match inside the same work', () => {
    const { matches } = matchAnimeStaff(
      [{ staffId: 1, names: ['Seki, Tomokazu'] }],
      [node(100, 'Tomokazu Seki'), node(101, 'Taro Iwashiro')]
    )
    expect(matches).toEqual([
      expect.objectContaining({ staffId: 1, anilistStaffId: 100 }),
    ])
  })

  it('rejects when two AniList nodes share the name', () => {
    const { matches, ambiguous } = matchAnimeStaff(
      [{ staffId: 1, names: ['Seki, Tomokazu'] }],
      [node(100, 'Tomokazu Seki'), node(102, 'Seki Tomokazu')]
    )
    expect(matches).toHaveLength(0)
    expect(ambiguous[0]?.candidates.sort()).toEqual([100, 102])
  })

  it('rejects when two of our staff claim the same node', () => {
    const { matches, ambiguous } = matchAnimeStaff(
      [
        { staffId: 1, names: ['Seki, Tomokazu'] },
        { staffId: 2, names: ['Tomokazu Seki'] },
      ],
      [node(100, 'Tomokazu Seki')]
    )
    expect(matches).toHaveLength(0)
    expect(ambiguous).toHaveLength(2)
  })

  it('does not match on an empty name', () => {
    const { matches } = matchAnimeStaff(
      [{ staffId: 1, names: [''] }],
      [node(100, '')]
    )
    expect(matches).toHaveLength(0)
  })
})

describe('staff mapping book', () => {
  const m = (staffId: number, anilistStaffId: number, work: number) => ({
    staffId,
    anilistStaffId,
    image: `https://x/${anilistStaffId}.png`,
    work,
    rule: 'name',
  })

  it('accepts consistent evidence and rates ≥2 works as high', () => {
    const book = new StaffMappingBook()
    book.addMatch(m(1, 100, 10))
    book.addMatch(m(1, 100, 11))
    book.addMatch(m(2, 200, 10))
    const { accepted } = book.resolve()
    expect(accepted.find((a) => a.staffId === 1)?.confidence).toBe('high')
    expect(accepted.find((a) => a.staffId === 2)?.confidence).toBe('medium')
  })

  it('rejects a staff pointing at two AniList ids', () => {
    const book = new StaffMappingBook()
    book.addMatch(m(1, 100, 10))
    book.addMatch(m(1, 101, 11))
    const { accepted, ambiguous } = book.resolve()
    expect(accepted).toHaveLength(0)
    expect(ambiguous[0]).toMatchObject({
      staffId: 1,
      reason: 'conflicting-ids',
    })
  })

  it('rejects two staff sharing one AniList id', () => {
    const book = new StaffMappingBook()
    book.addMatch(m(1, 100, 10))
    book.addMatch(m(2, 100, 11))
    const { accepted, ambiguous } = book.resolve()
    expect(accepted).toHaveLength(0)
    expect(ambiguous.map((a) => a.reason)).toEqual([
      'shared-anilist-id',
      'shared-anilist-id',
    ])
  })

  it('keeps work-level ambiguity only for staff that were not accepted', () => {
    const book = new StaffMappingBook()
    book.addMatch(m(1, 100, 10))
    book.addAmbiguity({
      staffId: 1,
      work: 11,
      reason: 'multiple-name-matches',
      candidates: [5, 6],
    })
    book.addAmbiguity({
      staffId: 3,
      work: 11,
      reason: 'no-name-match',
      candidates: [7, 8],
    })
    const { accepted, ambiguous } = book.resolve()
    expect(accepted.map((a) => a.staffId)).toEqual([1])
    expect(ambiguous.map((a) => a.staffId)).toEqual([3])
  })
})
