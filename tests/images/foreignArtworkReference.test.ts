import { describe, expect, test } from 'bun:test'
import { levelOf } from '../../src/libs/images/foreignArtwork/level.js'
import {
  classify,
  parseReference,
} from '../../src/libs/images/foreignArtwork/reference.js'

const fribb = parseReference([
  { mal_id: 1, tvdb_id: 76885, themoviedb_id: { tv: 30991 } },
  { mal_id: 5, tvdb_id: 76885, themoviedb_id: { movie: [11299] } },
  { mal_id: 32281, themoviedb_id: { movie: [372058] } },
  { mal_id: 'x', tvdb_id: 1 },
  null,
])

describe('parseReference', () => {
  test('keeps kind-aware ids and the reverse index', () => {
    expect(fribb.byMal.get(5)).toEqual({
      tvdb: [{ kind: 'series', id: 76885 }],
      tmdb: [{ kind: 'movie', id: 11299 }],
    })
    expect(fribb.byTitle.get('tvdb-series-76885')).toEqual([1, 5])
    expect(fribb.byMal.size).toBe(3)
  })
})

describe('classify', () => {
  const refs = [fribb.byMal.get(1) ?? null]

  test('the same id and kind is confirmed', () => {
    expect(
      classify({ provider: 'tvdb', kind: 'series', id: 76885 }, refs)
    ).toBe('confirmed')
  })

  test('another id of the same namespace is contradicted', () => {
    expect(classify({ provider: 'tvdb', kind: 'series', id: 7 }, refs)).toBe(
      'contradicted'
    )
  })

  test('the same number in the other kind is contradicted', () => {
    expect(classify({ provider: 'tvdb', kind: 'movie', id: 76885 }, refs)).toBe(
      'contradicted'
    )
  })

  test('a series reference says nothing about a movie id', () => {
    expect(classify({ provider: 'tvdb', kind: 'movie', id: 7 }, refs)).toBe(
      'unreferenced'
    )
  })

  test('an unknown tmdb kind is confirmed by the number', () => {
    expect(classify({ provider: 'tmdb', kind: null, id: 30991 }, refs)).toBe(
      'confirmed'
    )
  })

  test('a later reference can confirm what the first contradicts', () => {
    const second = { tvdb: [{ kind: 'series' as const, id: 7 }], tmdb: [] }
    expect(
      classify({ provider: 'tvdb', kind: 'series', id: 7 }, [...refs, second])
    ).toBe('confirmed')
  })
})

describe('levelOf', () => {
  const foreign = { verdict: 'foreign' as const, evidence: '' }

  test('foreign is proven only with every possible owner identified', () => {
    expect(levelOf('contradicted', [foreign], 0)).toBe('proven')
    expect(levelOf('unreferenced', [foreign, null], 0)).toBe('suspected')
  })

  test('without an owner a contradiction is only a suspicion', () => {
    expect(levelOf('contradicted', [null], 0)).toBe('suspected')
    expect(levelOf('unreferenced', [null], 0)).toBe('unknown')
    expect(levelOf('unreferenced', [null], 2)).toBe('suspected')
  })

  test('a confirmed id or a matching owner is legitimate', () => {
    expect(levelOf('confirmed', [null], 0)).toBe('legitimate')
    expect(
      levelOf('unreferenced', [{ verdict: 'match', evidence: '' }], 0)
    ).toBe('legitimate')
  })
})
