import { describe, expect, test } from 'bun:test'
import { parseAboutArgs } from '../src/libs/about-facts/args.js'
import { runAboutFacts } from '../src/libs/about-facts/run.js'
import type { AboutRow, AboutStore } from '../src/types/aboutFacts.js'

const row = (id: number, about: string, current = {}): AboutRow => ({
  id,
  name: `c${id}`,
  about,
  current: {
    age: null,
    height: null,
    weight: null,
    blood_type: null,
    birthday: null,
    ...current,
  },
  dateOfBirth: null,
})

const storeOf = (rows: AboutRow[]) => {
  const fills: unknown[] = []
  const store: AboutStore = {
    load: async (after, size) =>
      rows.filter((r) => r.id > after).slice(0, size),
    fill: async (field, values) => {
      fills.push([field, values])
      return values.length
    },
  }
  return { store, fills }
}

const rows = [
  row(1, 'Age: 17\nHeight: 165 cm\nBirthday: July 7'),
  row(2, 'Age: 18\nBlood type: A', { age: '18', blood_type: 'B' }),
  row(3, 'Age: 16/17\nHeight: 2 cm', { height: '' }),
]

describe('runAboutFacts', () => {
  test('fills only empty columns and reports', async () => {
    const { store, fills } = storeOf(rows)
    const report = await runAboutFacts({ store, dry: false, pageSize: 2 })
    expect(fills).toEqual([
      ['age', [{ id: 1, value: '17' }]],
      ['height', [{ id: 1, value: 165 }]],
      ['birthday', [{ id: 1, value: '--07-07' }]],
    ])
    expect(report.scanned).toBe(3)
    expect(report.fields.age).toEqual({
      found: 3,
      filled: 1,
      skipped: 1,
      ambiguous: 1,
      reasons: { already_set: 1, several_values: 1 },
    })
    expect(report.birthday).toEqual({ day_without_year: 1 })
    expect(report.agreement.age).toMatchObject({ compared: 1, agreed: 1 })
    expect(report.agreement.blood_type).toMatchObject({
      compared: 1,
      agreed: 0,
      disagreements: [
        { id: 2, stored: 'B', parsed: 'A', line: 'Blood type: A' },
      ],
    })
    expect(report.rejected).toEqual([
      { id: 3, field: 'height', line: 'Height: 2 cm' },
    ])
    expect(report.samples).toContainEqual({
      id: 1,
      name: 'c1',
      field: 'age',
      line: 'Age: 17',
      value: '17',
    })
  })

  test('dry run writes nothing; limit stops the scan', async () => {
    const { store, fills } = storeOf(rows)
    const report = await runAboutFacts({ store, dry: true, limit: 1 })
    expect(fills).toEqual([])
    expect(report.scanned).toBe(1)
    expect(report.fields.age?.filled).toBe(1)
  })
})

test('arguments', () => {
  expect(parseAboutArgs(['--dry', '--limit', '5'])).toEqual({
    dry: true,
    limit: 5,
    allowRemote: false,
  })
  expect(() => parseAboutArgs(['--limit', 'x'])).toThrow('--limit')
  expect(() => parseAboutArgs(['--nope'])).toThrow('Unknown argument')
})

describe('birthday', () => {
  const years = new Map([
    [1, 1990],
    [2, 1980],
    [3, 2044],
    [4, 1991],
    [5, 17],
    [6, 1999],
    [7, 1994],
    [171, 1986],
  ])
  const cases: AboutRow[] = [
    row(1, 'Birthday: July 7'),
    row(2, 'Birthday: April 1, 1965'),
    row(3, ''),
    row(4, 'Birthday: April'),
    row(5, ''),
    row(6, 'Birthday: February 29'),
    { ...row(7, ''), dateOfBirth: '1994-08-14' },
    row(8, 'Birthday: May 3', { birthday: '--05-03' }),
    { ...row(9, 'Birthday: May 3'), dateOfBirth: '1990-06-01' },
    row(10, 'Birthday: unknown'),
    row(171, 'Birthday: May 3'),
  ]

  test('joins the biography day with the saved year; doubtful ones stay', async () => {
    const { store, fills } = storeOf(cases)
    const report = await runAboutFacts({ store, dry: false, years })
    expect(fills).toEqual([
      [
        'birthday',
        [
          { id: 1, value: '1990-07-07' },
          { id: 3, value: '2044' },
        ],
      ],
    ])
    expect(report.birthday).toEqual({
      full_date: 1,
      year_only: 1,
      year_conflict: 1,
      unrecognised: 1,
      doubtful_year: 1,
      not_leap_year: 1,
      has_date: 1,
      already_set: 1,
      date_conflict: 1,
      unknown: 1,
      known_doubtful: 1,
    })
  })
})
