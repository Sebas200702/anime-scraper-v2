import { describe, expect, test } from 'bun:test'
import {
  type Studio,
  matchStudios,
  normalizeName,
} from '../../src/libs/images/studios/match.js'

const company = (id: number, name: string) => ({ id, name })
const studio = (
  producerId: number,
  names: string[],
  works: { id: number; name: string }[][]
): Studio => ({
  producerId,
  names,
  works: works.map((companies, i) => ({ animeId: i + 1, companies })),
})
const one = (s: Studio) => matchStudios([s])[0]!

describe('normalizeName', () => {
  test('drops case, accents, punctuation and legal suffixes only', () => {
    expect(normalizeName('Studio Pierrot Co., Ltd.')).toBe('studiopierrot')
    expect(normalizeName('Production I.G')).toBe('productionig')
    expect(normalizeName('Toei Animation')).not.toBe(
      normalizeName('Toei Company')
    )
  })
})

describe('matchStudios', () => {
  test('two shared anime with a normalized name match', () => {
    const c = company(10, 'Bones Inc.')
    expect(one(studio(1, ['Bones'], [[c], [c]]))).toMatchObject({
      status: 'matched',
      companyId: 10,
      shared: 2,
    })
  })
  test('one shared anime needs the exact name', () => {
    expect(one(studio(1, ['Bones'], [[company(10, 'BONES')]]))).toMatchObject({
      status: 'matched',
    })
    expect(
      one(studio(1, ['Bones'], [[company(10, 'Bones Inc.')]]))
    ).toMatchObject({ status: 'doubtful', reason: 'one anime, name not exact' })
  })
  test('another company of the production is never taken by id alone', () => {
    const parent = company(5, 'Toei Company')
    expect(
      one(studio(1, ['Toei Animation'], [[parent], [parent]]))
    ).toMatchObject({ status: 'none' })
  })
  test('a name that differs by a generic word is only doubtful', () => {
    const c = company(7, 'Pierrot')
    expect(one(studio(1, ['Studio Pierrot'], [[c], [c]]))).toMatchObject({
      status: 'doubtful',
      reason: 'name differs by a generic word',
      companyId: 7,
    })
  })
  test('any title of the studio counts', () => {
    const c = company(3, 'A.C.G.T')
    expect(one(studio(1, ['ACGT', 'A.C.G.T'], [[c]]))).toMatchObject({
      status: 'matched',
    })
  })
  test('two agreeing companies are doubtful', () => {
    const a = company(1, 'Gallop')
    const b = company(2, 'Gallop')
    expect(one(studio(1, ['Gallop'], [[a], [b]]))).toMatchObject({
      status: 'doubtful',
      reason: 'several companies agree',
    })
  })
  test('one company claimed by two studios is doubtful for both', () => {
    const c = company(9, 'Ajia-do')
    const out = matchStudios([
      studio(1, ['Ajia-do'], [[c]]),
      studio(2, ['Ajia-Do'], [[c]]),
    ])
    expect(out.map((m) => m.status)).toEqual(['doubtful', 'doubtful'])
  })
})
