import { describe, expect, test } from 'bun:test'
import { isAcceptableTmdbCandidate } from '../src/shared/tmdbCandidate.js'

const base = {
  id: 1,
  name: 'Kakegurui',
  originalName: '賭ケグルイ',
  firstAirDate: '2019-07-01',
  mediaType: 'tv' as const,
  isAnimation: true,
}
const row = { title: 'Kakegurui', year: 2019, type: 'TV' }

describe('isAcceptableTmdbCandidate', () => {
  test('rechaza un candidato de acción real aunque título y año cuadren', () => {
    expect(
      isAcceptableTmdbCandidate({ ...base, isAnimation: false }, row)
    ).toBe(false)
  })

  test('acepta un candidato animado con título y año correctos', () => {
    expect(isAcceptableTmdbCandidate(base, row)).toBe(true)
  })

  test('mantiene las reglas de título, año y tipo', () => {
    expect(
      isAcceptableTmdbCandidate(
        { ...base, name: 'Otro', originalName: 'X' },
        row
      )
    ).toBe(false)
    expect(
      isAcceptableTmdbCandidate({ ...base, firstAirDate: '2015-01-01' }, row)
    ).toBe(false)
    expect(
      isAcceptableTmdbCandidate({ ...base, mediaType: 'movie' }, row)
    ).toBe(false)
    expect(
      isAcceptableTmdbCandidate({ ...base, firstAirDate: '2018-12-31' }, row)
    ).toBe(true)
  })
})
