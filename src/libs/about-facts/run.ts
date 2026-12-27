import type {
  AboutColumn,
  AboutReport,
  AboutStore,
} from '../../types/aboutFacts.js'
import { COLUMNS, type Pending, emptyReport, tallyRow } from './tally.js'

export interface AboutDeps {
  store: AboutStore
  dry: boolean
  /** Characters with a biography to read, from the lowest id. */
  limit?: number
  pageSize?: number
  /** Birth years saved from cleared dates, by character id. */
  years?: Map<number, number>
}

/**
 * Facts from the labelled lines of `character.about`, written into empty
 * columns only, so a repeated run continues where values are still missing.
 */
export const runAboutFacts = async (deps: AboutDeps): Promise<AboutReport> => {
  const report = emptyReport()
  const pageSize = deps.pageSize ?? 5_000
  let after = 0
  while (report.scanned < (deps.limit ?? Number.POSITIVE_INFINITY)) {
    const size = Math.min(
      pageSize,
      (deps.limit ?? Number.POSITIVE_INFINITY) - report.scanned
    )
    const rows = await deps.store.load(after, size)
    if (rows.length === 0) break
    const pending: Pending = {}
    // `filled` counts queued values until the page is written.
    const before = COLUMNS.map((f) => report.fields[f]?.filled ?? 0)
    for (const row of rows)
      tallyRow(row, report, pending, deps.years?.get(row.id))
    if (!deps.dry) {
      for (const [i, field] of COLUMNS.entries()) {
        const values = pending[field as AboutColumn]
        const count = report.fields[field]
        if (!values || !count) continue
        count.filled = (before[i] ?? 0) + (await deps.store.fill(field, values))
      }
    }
    after = (rows.at(-1) as { id: number }).id
  }
  return report
}
