import { describe, expect, test } from 'bun:test'
import { normalizeMalDate, parseMalDate } from '../src/libs/mal/dates.js'
import { processAnimeMalDetails } from '../src/processors/mal.js'
import type { ScrapingTask } from '../src/types/index.js'

describe('normalizeMalDate', () => {
  test('full date is kept as-is for both edges', () => {
    expect(normalizeMalDate('2018-04-05', 'start')).toBe('2018-04-05')
    expect(normalizeMalDate('2018-04-05', 'end')).toBe('2018-04-05')
  })

  test('year-only: first day for start, last day for end', () => {
    expect(normalizeMalDate('2018', 'start')).toBe('2018-01-01')
    expect(normalizeMalDate('2018', 'end')).toBe('2018-12-31')
  })

  test('year-month: first/last day, leap years included', () => {
    expect(normalizeMalDate('2018-04', 'start')).toBe('2018-04-01')
    expect(normalizeMalDate('2018-04', 'end')).toBe('2018-04-30')
    expect(normalizeMalDate('2020-02', 'end')).toBe('2020-02-29')
    expect(normalizeMalDate('2019-02', 'end')).toBe('2019-02-28')
  })

  test('garbage and empty values yield undefined', () => {
    expect(normalizeMalDate(undefined, 'start')).toBeUndefined()
    expect(normalizeMalDate('', 'end')).toBeUndefined()
    expect(normalizeMalDate('2018-13', 'end')).toBeUndefined()
    expect(normalizeMalDate('soon', 'end')).toBeUndefined()
  })

  test('parseMalDate returns a UTC Date', () => {
    expect(parseMalDate('2018', 'end')?.toISOString()).toBe(
      '2018-12-31T00:00:00.000Z'
    )
  })
})

describe('processAnimeMalDetails partial dates', () => {
  const task = {
    payload: { animeId: 7 },
    entityId: 'anime_mal_7',
  } as unknown as ScrapingTask
  const run = (start: string, end: string) =>
    processAnimeMalDetails(
      { id: 7, title: 'x', start_date: start, end_date: end } as never,
      task
    ).animeStats!

  test('year-only end is never earlier than the start', () => {
    const stats = run('2018-04-05', '2018')
    expect(stats.airedFrom).toBe('2018-04-05')
    expect(stats.airedTo).toBe('2018-12-31')
    expect(Date.parse(stats.airedTo!)).toBeGreaterThanOrEqual(
      Date.parse(stats.airedFrom!)
    )
  })

  test('month-only end uses the last day of the month', () => {
    const stats = run('2018-04-05', '2018-04')
    expect(stats.airedTo).toBe('2018-04-30')
  })

  test('start with partial precision uses the first day', () => {
    const stats = run('2018', '2019-06-10')
    expect(stats.airedFrom).toBe('2018-01-01')
    expect(stats.airedTo).toBe('2019-06-10')
  })
})
