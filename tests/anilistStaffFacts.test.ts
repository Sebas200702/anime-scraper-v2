import { describe, expect, test } from 'bun:test'
import { collectStaffFacts } from '../src/repositories/anilistMedia/staffFacts.js'

const person = (
  anilistId: number,
  gender: string | null,
  favourites: number | null,
  birthYear: number | null = 1970
) => ({ anilistId, gender, favourites, birthYear })

describe('collectStaffFacts (S5)', () => {
  test('one row per person with the values the columns take', () => {
    expect(
      collectStaffFacts([
        person(1, null, 4),
        person(1, 'Female', 4),
        person(2, 'unknown', null),
        person(3, 'Male', 0),
      ])
    ).toEqual({
      gender: [
        { anilistId: 1, value: 'Female' },
        { anilistId: 3, value: 'Male' },
      ],
      favorites: [
        { anilistId: 1, value: 4 },
        { anilistId: 3, value: 0 },
      ],
    })
  })

  test('a birth year alone is never turned into a date_of_birth', () => {
    const facts = collectStaffFacts([person(1, null, null, 1970)])
    expect(Object.keys(facts)).toEqual(['gender', 'favorites'])
    expect(facts.gender).toEqual([])
  })
})
