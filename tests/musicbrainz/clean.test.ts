import { expect, test } from 'bun:test'
import { agreedFormation } from '../../src/libs/musicbrainz/formation.js'
import {
  cleanAnswer,
  isMusicOccupation,
} from '../../src/libs/musicbrainz/occupations.js'

test('only occupations of music, voice or performance are kept', () => {
  for (const o of ['singer', 'seiyū', 'record producer', 'actor'])
    expect(isMusicOccupation(o)).toBe(true)
  for (const o of ['manufacturer', 'graphic designer', 'engineer', 'poet'])
    expect(isMusicOccupation(o)).toBe(false)
})

test('the Wikidata cache keeps no unrelated or sensitive occupation', () => {
  const row = (value: string) => ({
    id: { value: '1' },
    prop: { value: 'occupation' },
    value: { value },
  })
  const cleaned = cleanAnswer({
    results: {
      bindings: [row('singer'), row('manufacturer'), row('politician')],
    },
  })
  const text = JSON.stringify(cleaned)
  expect(text).toContain('singer')
  expect(text).not.toContain('manufacturer')
  expect(text).not.toContain('politician')
  expect(text).toContain('nolinks')
})

test('a formation date needs both sources', () => {
  const day = { formed_date: '2016-06-04', formed_precision: 'day' }
  expect(agreedFormation(day, '2016-06-04')).toEqual(day)
  expect(agreedFormation(day, '2016')).toEqual({
    formed_date: '2016-01-01',
    formed_precision: 'year',
  })
  expect(agreedFormation(day, '1989')).toEqual({})
  expect(agreedFormation(day, null)).toEqual({})
})
