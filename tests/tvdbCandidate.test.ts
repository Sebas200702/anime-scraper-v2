import { describe, expect, test } from 'bun:test'
import {
  isAcceptableTvdbCandidate,
  pickTvdbId,
} from '../src/shared/tvdbCandidate.js'

const row = {
  title: 'Kimi no Na wa.',
  title_english: 'Your Name.',
  title_japanese: '君の名は。',
  year: 2016,
  type: 'Movie',
}
const hit = (tvdb_id: string, name: string, year = '2016') => ({
  tvdb_id,
  name,
  year,
  type: 'movie',
})

describe('isAcceptableTvdbCandidate', () => {
  test('rejects a title that only contains ours', () => {
    expect(
      isAcceptableTvdbCandidate(hit('341', 'Call Me by Your Name', '2017'), row)
    ).toBe(false)
  })

  test('accepts an equal name or alias in any of our titles', () => {
    expect(isAcceptableTvdbCandidate(hit('1', 'Your Name'), row)).toBe(true)
    expect(isAcceptableTvdbCandidate(hit('1', '君の名は。'), row)).toBe(true)
    expect(
      isAcceptableTvdbCandidate(
        { ...hit('1', 'Otro', '2017'), aliases: ['Kimi no Na wa'] },
        row
      )
    ).toBe(true)
  })

  test('needs the kind and both years within 1', () => {
    const same = hit('1', 'Your Name')
    expect(isAcceptableTvdbCandidate({ ...same, type: 'series' }, row)).toBe(
      false
    )
    expect(isAcceptableTvdbCandidate({ ...same, year: '2014' }, row)).toBe(
      false
    )
    expect(isAcceptableTvdbCandidate({ ...same, year: undefined }, row)).toBe(
      false
    )
    expect(isAcceptableTvdbCandidate(same, { ...row, year: null })).toBe(false)
  })
})

describe('pickTvdbId', () => {
  test('discards two valid ids', () => {
    expect(
      pickTvdbId([hit('2', 'Your Name'), hit('1', 'Your Name')], row)
    ).toEqual({ tvdbId: null, ambiguous: true })
  })

  test('keeps a single exact-year winner', () => {
    expect(
      pickTvdbId([hit('2', 'Your Name'), hit('1', 'Your Name', '2017')], row)
    ).toEqual({ tvdbId: 2, ambiguous: false })
  })
})
