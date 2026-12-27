/**
 * Fills missing TheTVDB / TMDB ids from ani.zip mappings.
 *
 * Shares the ani.zip client, cache and proxy pool with the image run
 * (`run.ts`): a MAL id fetched by either run is served from cache to the
 * other. Stops on a ban, an empty proxy pool or a long failure streak.
 */
import type { ArtworkGate } from '../../artworkGate/types.js'
import { AnizipBanError, type AnizipClient } from './client.js'
import { confirmIds } from './confirm.js'
import { type IdsWriter, parseAnizipIds } from './ids.js'
import { NoProxiesError } from './pool.js'
import { FailureStreakError, MAX_FAILURE_STREAK } from './transient.js'

export interface IdsReport {
  targets: number
  fetched: number
  notFound: number
  noIds: number
  tvdbFilled: number
  tmdbFilled: number
  /** Ids of a title the identity gate did not confirm: not stored. */
  tvdbRejected: number
  tmdbRejected: number
  failed: number
}

export interface IdsDeps {
  client: Pick<AnizipClient, 'get'>
  writer: IdsWriter
  gate: ArtworkGate
  dry: boolean
  concurrency?: number
  maxFailureStreak?: number
}

export const runAnizipIds = async (
  malIds: number[],
  deps: IdsDeps
): Promise<IdsReport> => {
  const report: IdsReport = {
    targets: malIds.length,
    fetched: 0,
    notFound: 0,
    noIds: 0,
    tvdbFilled: 0,
    tmdbFilled: 0,
    tvdbRejected: 0,
    tmdbRejected: 0,
    failed: 0,
  }
  const queue = [...malIds]
  const maxStreak = deps.maxFailureStreak ?? MAX_FAILURE_STREAK
  let stopError: unknown
  let streak = 0

  const handle = async (malId: number) => {
    const entry = await deps.client.get(malId)
    if (entry.status === 'notfound') {
      report.notFound++
      return
    }
    report.fetched++
    const ids = parseAnizipIds(malId, entry)
    if (!ids) {
      report.noIds++
      return
    }
    // Only the ids that would be written are worth a lookup.
    const wanted = await deps.writer.fill(malId, ids, true)
    if (!wanted.tvdb && !wanted.tmdb) return
    const confirmed = await confirmIds(deps.gate, malId, {
      tvdbId: wanted.tvdb ? ids.tvdbId : null,
      tmdbId: wanted.tmdb ? ids.tmdbId : null,
    })
    if (wanted.tvdb && !confirmed.tvdbId) report.tvdbRejected++
    if (wanted.tmdb && !confirmed.tmdbId) report.tmdbRejected++
    const filled = await deps.writer.fill(malId, confirmed, deps.dry)
    if (filled.tvdb) report.tvdbFilled++
    if (filled.tmdb) report.tmdbFilled++
  }

  const worker = async () => {
    for (;;) {
      const malId = queue.shift()
      if (malId === undefined || stopError) return
      try {
        await handle(malId)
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
  if (stopError) throw Object.assign(stopError as Error, { report })
  return report
}
