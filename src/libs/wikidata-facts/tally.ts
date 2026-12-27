import type {
  Entity,
  FactField,
  FactKind,
  FieldCount,
  FillRow,
  KindFactsReport,
} from '../../types/wikidataFacts.js'
import { agreesWithBirthday } from './birthday.js'
import { FIELDS } from './fields.js'
import type { Match } from './match.js'

export type Pending = Partial<Record<FactField, FillRow[]>>

export const emptyKindReport = (): KindFactsReport => ({
  targets: 0,
  matched: 0,
  matchedByAnilistOnly: 0,
  failedChunks: 0,
  conflicts: [],
  ambiguousIds: [],
  fields: {},
  skippedReasons: {},
})

export const fieldCount = (
  report: KindFactsReport,
  field: FactField
): FieldCount => {
  report.fields[field] ??= {
    found: 0,
    filled: 0,
    skipped: 0,
    ambiguous: 0,
  }
  return report.fields[field]
}

const bump = (report: KindFactsReport, reason: string) => {
  report.skippedReasons[reason] = (report.skippedReasons[reason] ?? 0) + 1
}

/** Counts one entity and queues the values its empty columns can take. */
export const tallyEntity = (
  kind: FactKind,
  entity: Entity,
  match: Match,
  report: KindFactsReport,
  pending: Pending
): void => {
  if (match.kind === 'conflict') report.conflicts.push(entity.id)
  if (match.kind === 'ambiguous') report.ambiguousIds.push(entity.id)
  if (match.kind !== 'match') return
  report.matched++
  if (match.anilistOnly) report.matchedByAnilistOnly++
  if (match.facts.monthDayOnly) bump(report, 'month_day_only')

  for (const [name, read] of Object.entries(FIELDS[kind])) {
    const field = name as FactField
    const result = read(match.facts)
    if (!result) continue
    const count = fieldCount(report, field)
    if ('ambiguous' in result) count.ambiguous++
    else if ('unusable' in result) {
      count.skipped++
      bump(report, result.unusable)
    } else {
      count.found++
      if (entity.current[field]) {
        count.skipped++
        bump(report, 'already_set')
      } else if (
        field === 'date_of_birth' &&
        !agreesWithBirthday(String(result.value), entity.current.birthday)
      ) {
        count.skipped++
        bump(report, 'conflict')
      } else {
        pending[field] ??= []
        pending[field].push({ id: entity.id, value: result.value })
      }
    }
  }
}
