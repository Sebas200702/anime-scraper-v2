import { describe, expect, test } from 'bun:test'
import {
  formatBirthday,
  formatEstablished,
  readDate,
  toTimestamp,
} from '../src/libs/wikidata-facts/dates.js'
import {
  mapAnilistGender,
  mapBloodType,
  mapWikidataGender,
  toCentimetres,
} from '../src/libs/wikidata-facts/values.js'

const day = { time: '1998-04-03T00:00:00Z', precision: 11 }
const month = { time: '1998-04-01T00:00:00Z', precision: 10 }
const year = { time: '1998-01-01T00:00:00Z', precision: 9 }
const decade = { time: '1990-01-01T00:00:00Z', precision: 8 }

describe('dates keep their precision', () => {
  test('birthday: ISO day, month, year; coarser is dropped', () => {
    expect(formatBirthday(readDate(day))).toBe('1998-04-03')
    expect(formatBirthday(readDate(month))).toBe('1998-04')
    expect(formatBirthday(readDate(year))).toBe('1998')
    expect(readDate(decade)).toBeNull()
  })

  test('date_of_birth: only day precision, midnight UTC', () => {
    expect(toTimestamp(readDate(day))).toBe('1998-04-03T00:00:00Z')
    expect(toTimestamp(readDate(month))).toBeNull()
    expect(toTimestamp(readDate(year))).toBeNull()
  })

  test('established: the MAL text format per precision', () => {
    expect(formatEstablished(readDate(day))).toBe('Apr 3, 1998')
    expect(formatEstablished(readDate(month))).toBe('Apr, 1998')
    expect(formatEstablished(readDate(year))).toBe('1998')
  })

  test('implausible or unreadable years are dropped', () => {
    for (const time of [
      '-0500-01-01T00:00:00Z',
      '0001-04-03T00:00:00Z',
      '3020-04-03T00:00:00Z',
      'http://www.wikidata.org/.well-known/genid/abc',
    ])
      expect(readDate({ time, precision: 11 })).toBeNull()
  })
})

describe('gender, blood type, height', () => {
  const q = (id: string) => `http://www.wikidata.org/entity/${id}`

  test('only values with a clear equivalent in the database', () => {
    expect(mapWikidataGender(q('Q6581097'))).toBe('Male')
    expect(mapWikidataGender(q('Q6581072'))).toBe('Female')
    expect(mapWikidataGender(q('Q48270'))).toBe('Non-binary')
    expect(mapWikidataGender(q('Q505371'))).toBe('Agender')
    expect(mapWikidataGender(q('Q1097630'))).toBeNull()
    expect(mapAnilistGender('Female')).toBe('Female')
    expect(mapAnilistGender('unknown')).toBeNull()
    expect(mapAnilistGender(null)).toBeNull()
  })

  test('blood type is the ABO letter', () => {
    expect(mapBloodType('blood type A')).toBe('A')
    expect(mapBloodType('AB Rh+')).toBe('AB')
    expect(mapBloodType('O−')).toBe('O')
    expect(mapBloodType('B positive')).toBe('B')
    expect(mapBloodType('Rh positive')).toBeNull()
    expect(mapBloodType('blood type')).toBeNull()
  })

  test('height is converted to whole centimetres', () => {
    expect(toCentimetres('1.75', q('Q11573'))).toBe(175)
    expect(toCentimetres('175', q('Q174728'))).toBe(175)
    expect(toCentimetres('1750', q('Q174789'))).toBe(175)
    expect(toCentimetres('70', q('Q218593'))).toBe(178)
    expect(toCentimetres('6', q('Q3710'))).toBe(183)
    expect(toCentimetres('175', q('Q11570'))).toBeNull()
    expect(toCentimetres('0', q('Q174728'))).toBeNull()
    expect(toCentimetres('90000', q('Q11573'))).toBeNull()
  })
})
