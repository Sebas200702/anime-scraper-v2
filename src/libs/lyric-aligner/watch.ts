import type { DailyBudget } from './budget.js'
/**
 * @module lyric-aligner/watch
 * The polling worker loop: claim and process cuts until aborted, within an
 * optional daily song budget.
 */
import type { Store } from './db/store.js'
import type { ProcessDeps } from './pipeline.js'
import { nextDelay, runNext } from './worker.js'

/** Longest single sleep, so an abort is noticed within a minute. */
const MAX_NAP_MS = 60_000

export interface WatchOptions {
  budget?: DailyBudget
  /** Process one queued cut (default: `runNext` counting the budget). */
  runOnce?: () => Promise<boolean>
  /** Sleep that resolves early on abort (default: real timers). */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
}

/** Sleep `ms`, returning early when `signal` aborts. */
export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done)
  })
}

/** Poll the queue until `signal` aborts; stops claiming when the budget is spent. */
export async function watchQueue(
  store: Store,
  deps: ProcessDeps,
  signal: AbortSignal,
  options: WatchOptions = {}
) {
  const { pollMinS, pollMaxS } = deps.config
  const { budget } = options
  const sleep = options.sleep ?? abortableSleep
  const runOnce =
    options.runOnce ?? (() => runNext(store, deps, () => budget?.spend()))
  let delay = pollMinS
  while (!signal.aborted) {
    if (budget?.reached()) {
      const wait = budget.msUntilReset()
      deps.log?.(
        `daily budget reached (${budget.used()}/${budget.max} songs); resuming in ${Math.ceil(wait / 60_000)} min`
      )
      await sleep(Math.min(wait, MAX_NAP_MS), signal)
      continue
    }
    let found = false
    try {
      found = await runOnce()
    } catch (error) {
      deps.log?.(`worker cycle failed: ${(error as Error).message}`)
    }
    delay = nextDelay(delay, found, pollMinS, pollMaxS)
    if (!found) await sleep(delay * 1000, signal)
  }
}
