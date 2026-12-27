import { describe, expect, test } from 'bun:test'
import { processAnilistMedia } from '../src/processors/anilistMedia.js'
import { mediaDeepSelection } from '../src/services/anilistMedia/selection.js'

const birthDateOf = (dateOfBirth: unknown) => {
  const node = {
    id: 1,
    name: { full: 'A', native: null, alternative: null },
    image: null,
    description: null,
    gender: null,
    dateOfBirth,
    bloodType: null,
    age: null,
    favourites: null,
  }
  const result = processAnilistMedia(
    {
      mediaType: 'ANIME',
      media: {
        id: 1,
        idMal: 1,
        characters: { edges: [{ role: 'MAIN', node, voiceActors: [] }] },
        staff: { edges: [] },
        relations: { edges: [] },
        externalLinks: [],
      },
    } as never,
    { payload: { mediaId: 1 } } as never
  )
  return result.characters[0]?.birthDate
}

describe('character birth date', () => {
  test('needs year, month and day', () => {
    expect(birthDateOf({ year: 1998, month: 4, day: 3 })).toBe(
      '1998-04-03T00:00:00Z'
    )
  })

  test.each([
    ['year only', { year: 1998, month: null, day: null }],
    ['no day', { year: 1998, month: 4, day: null }],
    ['no year', { year: null, month: 4, day: 3 }],
    ['impossible day', { year: 1998, month: 2, day: 30 }],
    ['nothing', null],
  ])('%s is no date', (_, value) => {
    expect(birthDateOf(value)).toBeNull()
  })

  test('the query asks month and day of characters', () => {
    expect(mediaDeepSelection('1', '1')).toContain(
      'dateOfBirth { year month day }'
    )
  })
})
