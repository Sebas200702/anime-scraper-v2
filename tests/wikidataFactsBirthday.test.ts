import { describe, expect, test } from 'bun:test'
import { agreesWithBirthday } from '../src/libs/wikidata-facts/birthday.js'
import {
  emptyKindReport,
  tallyEntity,
} from '../src/libs/wikidata-facts/tally.js'
import type { FactKind } from '../src/types/wikidataFacts.js'

const born = '1998-04-03T00:00:00Z'

describe('date_of_birth must agree with a stored birthday', () => {
  test('staff formats: every part present must agree', () => {
    for (const text of [null, '', '1998-04-03', '1998-04', '1998'])
      expect(agreesWithBirthday(born, text)).toBe(true)
    for (const text of ['1998-04-04', '1998-05', '1997'])
      expect(agreesWithBirthday(born, text)).toBe(false)
  })

  test('character `about` text', () => {
    for (const text of [
      'April 3',
      'April 3rd',
      '3 April',
      '3rd April, 1998',
      'Apr. 3, 1998 A.D.',
      'April 3 (Aries)',
      'April',
    ])
      expect(agreesWithBirthday(born, text)).toBe(true)
    for (const text of ['April 4', 'May 3', 'April 3, 1997'])
      expect(agreesWithBirthday(born, text)).toBe(false)
  })

  test('an unparseable birthday skips', () => {
    for (const text of ['Unknown', '4/3', 'April 3, Star Year 9', 'Tokyo'])
      expect(agreesWithBirthday(born, text)).toBe(false)
  })

  test('the disagreement is counted as conflict and not queued', () => {
    for (const kind of ['staff', 'character'] as FactKind[]) {
      const report = emptyKindReport()
      const pending = {}
      const births = new Map([['b', { time: born, precision: 11 }]])
      const facts = {
        genders: new Set<string>(),
        births,
        bloods: new Set<string>(),
        heights: new Map(),
        inceptions: new Map(),
        monthDayOnly: false,
      }
      tallyEntity(
        kind,
        { id: 1, malId: 1, anilistId: null, current: { birthday: 'May 3' } },
        { kind: 'match', facts },
        report,
        pending
      )
      expect(pending).not.toHaveProperty('date_of_birth')
      expect(report.fields.date_of_birth?.skipped).toBe(1)
      expect(report.skippedReasons.conflict).toBe(1)
    }
  })
})
