/** Counts one character, queues its fills and compares stored values. */
import type {
  AboutColumn,
  AboutFill,
  AboutReport,
  AboutRow,
  Parsed,
} from '../../types/aboutFacts.js'
import { parseAbout } from './parse.js'

export const COLUMNS: AboutColumn[] = ['age', 'height', 'weight', 'blood_type']

const EXAMPLES = 10

export type Pending = Partial<Record<AboutColumn, AboutFill[]>>

export const emptyReport = (): AboutReport => ({
  scanned: 0,
  fields: {},
  birthday: {},
  agreement: {},
  rejected: [],
  samples: [],
})

const fieldReport = (report: AboutReport, field: AboutColumn) => {
  report.fields[field] ??= {
    found: 0,
    filled: 0,
    skipped: 0,
    ambiguous: 0,
    reasons: {},
  }
  return report.fields[field]
}

const compare = (
  report: AboutReport,
  field: AboutColumn,
  row: AboutRow,
  stored: string,
  parsed: Parsed & { value: string | number }
) => {
  report.agreement[field] ??= {
    compared: 0,
    agreed: 0,
    percent: 0,
    disagreements: [],
  }
  const agreement = report.agreement[field]
  agreement.compared++
  if (stored.trim().toUpperCase() === String(parsed.value).toUpperCase())
    agreement.agreed++
  else if (agreement.disagreements.length < EXAMPLES)
    agreement.disagreements.push({
      id: row.id,
      stored,
      parsed: String(parsed.value),
      line: parsed.line,
    })
  agreement.percent =
    Math.round((agreement.agreed / agreement.compared) * 1000) / 10
}

export const tallyRow = (
  row: AboutRow,
  report: AboutReport,
  pending: Pending
): void => {
  report.scanned++
  const facts = parseAbout(row.about)
  for (const field of [...COLUMNS, 'birthday'] as const) {
    const parsed = facts[field]
    if (!parsed) continue
    if (
      'skip' in parsed &&
      parsed.skip === 'implausible' &&
      report.rejected.length < EXAMPLES * 3
    )
      report.rejected.push({ id: row.id, field, line: parsed.line })
    if (field === 'birthday') {
      const key = 'value' in parsed ? String(parsed.value) : parsed.skip
      report.birthday[key] = (report.birthday[key] ?? 0) + 1
      continue
    }
    const count = fieldReport(report, field)
    count.found++
    const bump = (reason: string) => {
      count.reasons[reason] = (count.reasons[reason] ?? 0) + 1
    }
    if ('skip' in parsed) {
      if (parsed.skip === 'several_values') count.ambiguous++
      else count.skipped++
      bump(parsed.skip)
      continue
    }
    const stored = row.current[field]
    if (stored !== null && stored !== '') {
      count.skipped++
      bump('already_set')
      compare(report, field, row, stored, parsed)
      continue
    }
    pending[field] ??= []
    pending[field].push({ id: row.id, value: parsed.value })
    // Every 97th fill: a spread of samples without keeping them all.
    if (count.filled % 97 === 0) {
      report.samples.push({
        id: row.id,
        name: row.name,
        field,
        line: parsed.line,
        value: parsed.value,
      })
    }
    count.filled++
  }
}
