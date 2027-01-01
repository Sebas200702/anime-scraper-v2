import { describe, expect, test } from 'bun:test'
import {
  cleanTitle,
  findWrongDates,
} from '../src/libs/manga-metadata/corrections/index.js'
import { mergeChapterFacts } from '../src/libs/manga-metadata/merge.js'

const monthly = (from: number, to: number, year: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => ({
    number: from + i,
    publishedAt: `${year + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-10`,
  }))

describe('findWrongDates', () => {
  test('a bulk upload years later loses its dates, however long it is', () => {
    const upload = Array.from({ length: 40 }, (_, i) => ({
      number: i + 1,
      publishedAt: '2018-02-01',
    }))
    const wrong = findWrongDates([...upload, ...monthly(41, 60, 2004)])
    expect(wrong).toEqual(upload.map(({ number }) => number))
  })

  test('a lone date out of order goes, small swaps and specials stay', () => {
    const run = monthly(1, 24, 2010)
    expect(findWrongDates(run)).toEqual([])
    const swapped = run.map((c) =>
      c.number === 5 ? { ...c, publishedAt: '2010-06-20' } : c
    )
    expect(findWrongDates(swapped)).toEqual([])
    const early = run.map((c) =>
      c.number === 20 ? { ...c, publishedAt: '2010-02-01' } : c
    )
    expect(findWrongDates(early)).toEqual([20])
    const special = { number: 3.5, publishedAt: '2016-01-01' }
    expect(findWrongDates([...run, special])).toEqual([])
  })

  test('a date before the work is false, unless most are', () => {
    const run = monthly(1, 24, 2010)
    const pilot = { number: 0.5, publishedAt: '2001-01-01' }
    expect(findWrongDates([pilot, ...run], '2010-01-10')).toEqual([0.5])
    expect(findWrongDates(run, '2015-01-01')).toEqual([])
  })
})

describe('cleanTitle', () => {
  test('takes out the number and the notes of the uploader', () => {
    expect(cleanTitle('Chapter 15: The Second Temple', '15.00')).toBe(
      'The Second Temple'
    )
    expect(cleanTitle('v2 :  Homeroom  [END]', '3')).toBe('Homeroom')
    for (const title of ['Ch.3', '003', '[END]', 'Ch. 3 (decensored)', ':'])
      expect(cleanTitle(title, '3.00')).toBeNull()
  })

  test('leaves real titles alone', () => {
    for (const title of [
      '...',
      '!?',
      '7000',
      'Chapter 9 of My Life',
      'Discord',
    ])
      expect(cleanTitle(title, '3.00')).toBe(title)
  })
})

test('a late official edition does not replace the first release', () => {
  const release = {
    number: '1',
    source: 'mangaupdates',
    publishedAt: '2003-05-01',
    publishedBy: 'Fans',
  } as const
  const official = { ...release, official: true, publishedBy: 'MANGA Plus' }
  const date = (publishedAt: string) =>
    mergeChapterFacts([release, { ...official, publishedAt }])[0]
  expect(date('2019-01-20')?.publishedAt).toBe('2003-05-01')
  expect(date('2003-05-20')?.publishedBy).toBe('MANGA Plus')
})
