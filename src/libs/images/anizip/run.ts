import { AnizipBanError, type AnizipClient } from './client.js'
import {
  type InsertReport,
  type MediaWriter,
  addReport,
  emptyInsertReport,
  insertFresh,
} from './media.js'
import { ANIZIP_SOURCE, parseAnizipImages } from './parse.js'
import { NoProxiesError } from './pool.js'
import type { ProcessedSet } from './state.js'
import { FailureStreakError, MAX_FAILURE_STREAK } from './transient.js'

export interface AnizipReport extends InsertReport {
  targets: number
  fetched: number
  notFound: number
  idMismatch: number
  noImages: number
  /** Targets whose request failed; retried on a rerun. */
  failed: number
}

export interface AnizipDeps {
  client: Pick<AnizipClient, 'get'>
  writer: MediaWriter
  processed: ProcessedSet
  dry: boolean
  concurrency?: number
  log?: (line: string) => void
  /** Consecutive failed targets that stop the run (default 200). */
  maxFailureStreak?: number
}

export const runAnizip = async (
  malIds: number[],
  deps: AnizipDeps
): Promise<AnizipReport> => {
  const report: AnizipReport = {
    ...emptyInsertReport(),
    targets: malIds.length,
    fetched: 0,
    notFound: 0,
    idMismatch: 0,
    noImages: 0,
    failed: 0,
  }
  const total = emptyInsertReport()
  const queue = [...malIds]
  let stopError: unknown
  let streak = 0
  const maxStreak = deps.maxFailureStreak ?? MAX_FAILURE_STREAK

  const worker = async () => {
    for (;;) {
      const malId = queue.shift()
      if (malId === undefined || stopError) return
      try {
        const entry = await deps.client.get(malId)
        if (entry.status === 'notfound') {
          report.notFound++
        } else {
          report.fetched++
          const parsed = parseAnizipImages(malId, entry)
          if (parsed.idMismatch) report.idMismatch++
          else if (parsed.items.length === 0 && parsed.skippedPlaceholder === 0)
            report.noImages++
          const inserted = await insertFresh(
            parsed.items,
            ANIZIP_SOURCE,
            deps.writer,
            deps.dry
          )
          inserted.skippedPlaceholder += parsed.skippedPlaceholder
          addReport(total, inserted)
        }
        if (!deps.dry) deps.processed.add(String(malId))
        streak = 0
      } catch (error) {
        if (
          error instanceof AnizipBanError ||
          error instanceof NoProxiesError
        ) {
          stopError = error
          return
        }
        report.failed++
        if (++streak >= maxStreak) {
          stopError = new FailureStreakError(streak, error)
          return
        }
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.max(1, deps.concurrency ?? 2) }, worker)
  )
  if (!deps.dry) await deps.processed.save()
  Object.assign(report, total)
  if (stopError) throw Object.assign(stopError as Error, { report })
  return report
}
