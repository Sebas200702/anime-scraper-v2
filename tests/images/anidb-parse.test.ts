import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import {
  ANIDB_CHARACTER_PRIORITY,
  anidbCharacterImageUrl,
} from '../../src/libs/images/anidb/constants.js'
import { parseAnidbCharacters } from '../../src/libs/images/anidb/parse.js'

const xml = readFileSync(
  'tests/fixtures/images/anidb/anime-characters.xml',
  'utf8'
)

describe('parseAnidbCharacters', () => {
  test('reads id, name, picture and type; decodes entities', () => {
    const chars = parseAnidbCharacters(xml)
    expect(chars).toEqual([
      {
        id: 101,
        name: 'Shichijou Aria',
        picture: '47813.jpg',
        type: 'main character in',
      },
      {
        id: 102,
        name: 'Tom & Jerry',
        picture: '47817.jpg',
        type: 'secondary cast in',
      },
      {
        id: 103,
        name: 'No Picture',
        picture: undefined,
        type: 'secondary cast in',
      },
    ])
  })
  test('empty or error documents yield nothing', () => {
    expect(
      parseAnidbCharacters('<error code="330">anime not found</error>')
    ).toEqual([])
  })
})

describe('image url', () => {
  test('uses the cdn.anidb.net main path (not cdn-eu)', () => {
    expect(anidbCharacterImageUrl('47813.jpg')).toBe(
      'https://cdn.anidb.net/images/main/47813.jpg'
    )
  })
  test('priority sits below MAL (25) so it is a fallback', () => {
    expect(ANIDB_CHARACTER_PRIORITY).toBeGreaterThan(25)
  })
})
