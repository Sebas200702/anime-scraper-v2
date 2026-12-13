/**
 * @module lyric-aligner/prefetch/run-types
 * Option and report shapes of the prefetch loop.
 */
import type { DailyBudget } from '../budget.js'
import type { RestampTarget } from './restamp.js'
import type { PrefetchCandidate } from './select.js'
import type { PrefetchState } from './state.js'

export type StopReason =
  | 'done'
  | 'budget'
  | 'errors'
  | 'interrupted'
  | 'unreachable'

export interface PrefetchCounts {
  synced: number
  plain: number
  none: number
  error: number
  skipped: number
}

export interface PrefetchReport extends PrefetchCounts {
  stopped: StopReason
  attempted: number
  /** Songs the budget still allows today (`null` = unlimited). */
  remainingBudget: number | null
}

export interface PrefetchOptions {
  baseUrl: string
  queue: PrefetchCandidate[]
  skipped: number
  limit: number
  sleepMs: number
  state: PrefetchState
  budget: DailyBudget
  fetchFn: (
    url: string,
    init: { headers: Record<string, string> }
  ) => Promise<Response>
  sleep: (ms: number) => Promise<void>
  signal?: AbortSignal
  /** Puts the cut a found song just touched back behind real requests. */
  restamp?: (targets: RestampTarget[]) => Promise<number>
  log?: (line: string) => void
}
