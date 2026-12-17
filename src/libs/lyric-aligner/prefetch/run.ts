/**
 * @module lyric-aligner/prefetch/run
 * Sequential prefetch loop: one request at a time against the LOCAL web app,
 * which resolves the lyrics at the providers and persists `music_lyrics` plus
 * the pending cut. Throttled, budgeted, aborts on repeated errors.
 */
import { classifyResponse } from './classify.js'
import { restampQuietly } from './restamp.js'
import type {
  PrefetchCounts,
  PrefetchOptions,
  PrefetchReport,
  StopReason,
} from './run-types.js'

export type {
  PrefetchCounts,
  PrefetchOptions,
  PrefetchReport,
  StopReason,
} from './run-types.js'

/** Floor of the pause between two requests, whatever the caller asks. */
export const MIN_SLEEP_MS = 2000
export const MAX_CONSECUTIVE_ERRORS = 5
const BACKOFF_BASE_MS = 30_000
const BACKOFF_MAX_MS = 300_000

const HEADERS = {
  'User-Agent': 'anime-scraper-lyrics-prefetch/1.0 (local dev, sequential)',
  Accept: 'application/json',
}

/** True when `/api/health/readiness` answers 200. */
export async function isServerReady(
  baseUrl: string,
  fetchFn: PrefetchOptions['fetchFn']
): Promise<boolean> {
  try {
    const response = await fetchFn(`${baseUrl}/api/health/readiness`, {
      headers: HEADERS,
    })
    return response.status === 200
  } catch {
    return false
  }
}

/** Ask the app for each song in order until a stop condition holds. */
export async function runPrefetch(
  options: PrefetchOptions
): Promise<PrefetchReport> {
  const { queue, state, budget, signal, log = () => {} } = options
  const counts: PrefetchCounts = {
    synced: 0,
    plain: 0,
    none: 0,
    error: 0,
    skipped: options.skipped,
  }
  const pause = Math.max(MIN_SLEEP_MS, options.sleepMs)
  let stopped: StopReason = 'done'
  let attempted = 0
  let consecutiveErrors = 0

  for (const song of queue) {
    if (attempted >= options.limit) break
    if (signal?.aborted) {
      stopped = 'interrupted'
      break
    }
    if (budget.reached()) {
      stopped = 'budget'
      break
    }
    if (attempted > 0) await options.sleep(pause)
    if (signal?.aborted) {
      stopped = 'interrupted'
      break
    }

    const url = `${options.baseUrl}/api/music/${song.musicId}/lyrics?cut=version:${song.versionId}`
    let outcome: 'synced' | 'plain' | 'none' | 'error' = 'error'
    let throttled = false
    try {
      ;({ outcome, throttled } = await classifyResponse(
        await options.fetchFn(url, { headers: HEADERS })
      ))
    } catch {
      // network failure: counted as an error below
    }
    attempted++
    budget.spend()
    counts[outcome]++
    if (outcome === 'synced' || outcome === 'plain')
      await restampQuietly(options, song, log)
    state.record(
      song.musicId,
      outcome === 'error' ? 'error' : outcome === 'none' ? 'none' : 'found'
    )
    log(`[prefetch] music ${song.musicId}: ${outcome}`)

    consecutiveErrors = outcome === 'error' ? consecutiveErrors + 1 : 0
    if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
      stopped = 'errors'
      break
    }
    if (throttled)
      await options.sleep(
        Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (consecutiveErrors - 1))
      )
  }

  return {
    ...counts,
    stopped,
    attempted,
    remainingBudget: Number.isFinite(budget.remaining())
      ? budget.remaining()
      : null,
  }
}
