import { describe, expect, test } from 'bun:test'
import { isSensitiveFact } from '../src/libs/entity-facts/sensitive.js'
import { draftFromClaims } from '../src/libs/entity-facts/wikidata.js'
import type { ItemClaims } from '../src/types/wikidataExtras.js'

const claims = (prop: string, ...values: string[]): ItemClaims =>
  new Map([[prop, new Map(values.map((value) => [value, { value }]))]])

const REFUSED: [string, string[]][] = [
  [
    'occupation',
    [
      'founder of religion',
      'religious leader',
      'religious person',
      'Anglican priest',
      'church musician',
      'deacon',
      'theologian',
      'minister',
      'rain shaman',
      'oracle',
      'psychic',
      'politician',
      'social politician',
      'member of parliament',
      'political activist',
      'activist',
      'LGBTQ rights activist',
      "women's rights activist",
      'suffragist',
      'environmentalist',
      'human rights defender',
      'pacifist',
      'revolutionary',
      'social reformer',
      'labor leader',
      'union representative',
      'drag queen',
      'AV idol',
      'AV director',
      'male AV actor',
      'pornographic film actor',
      'non-sex actor in a pornographic work',
      'erotic photography model',
      'nude model',
      'fetish model',
      'stripper',
      'exotic dancer',
      'sex offender',
      'Holocaust perpetrator',
      'slave driver',
      'yakuza',
    ],
  ],
  [
    'award',
    ['Golden Party Badge', 'GLAAD Vanguard Award', 'Lambda Literary Award'],
  ],
  [
    'education',
    [
      'Amsterdam Jewish Lyceum',
      'Hebrew Reali School',
      'Okazaki school for students with physical disabilities',
    ],
  ],
]

const KEPT: [string, string][] = [
  ['occupation', 'voice actor'],
  ['occupation', 'political scientist'],
  ['occupation', 'parliamentary stenographer'],
  ['occupation', 'gravure idol'],
  ['occupation', 'court chapel master'],
  ['award', 'Order of Isabella the Catholic'],
  ['award', 'Gusi Peace Prize'],
  ['education', 'International Christian University'],
  ['education', 'Saint Louis University'],
]

describe('sensitive facts about real people', () => {
  test.each(REFUSED)('refuses %s values', (kind, values) => {
    for (const value of values)
      expect([value, isSensitiveFact(kind, value)]).toEqual([value, true])
  })

  test('keeps ordinary values', () => {
    for (const [kind, value] of KEPT)
      expect([value, isSensitiveFact(kind, value)]).toEqual([value, false])
  })

  test('drops them from staff and artist drafts, not characters', () => {
    const data = claims('occupation', 'religious leader', 'singer')
    for (const kind of ['staff', 'artist'] as const)
      expect(
        draftFromClaims(kind, 'Q1', data).facts.map((f) => f.value)
      ).toEqual(['singer'])
    expect(
      draftFromClaims('character', 'Q1', data).facts.map((f) => f.value)
    ).toEqual(['religious leader', 'singer'])
  })
})
