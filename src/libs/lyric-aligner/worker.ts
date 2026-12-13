/**
 * @module lyric-aligner/worker
 * Queue handling: claim one cut, process it, persist, back off when idle;
 * plus the explicit single-cut run used by the CLI.
 */
import { PermanentError } from './audio.js'
import type { CutRow, Store } from './db/store.js'
import { type ProcessDeps, type ProcessResult, processCut } from './pipeline.js'
import { type Comparison, compareLines, isBetter } from './report.js'
import type { Job } from './types.js'

export interface CutRunOptions {
  /** Overwrite an already aligned/plain row. */
  force?: boolean
  /** Overwrite only when the new result is better than the stored one. */
  ifBetter?: boolean
}

export interface CutRunReport {
  cutKey: string
  written: boolean
  stored: { status: string; confidence: number | null } | null
  result: ProcessResult
  comparison: Comparison | null
}

/** Idle backoff: reset to the minimum after work, double up to the maximum. */
export function nextDelay(
  current: number,
  found: boolean,
  min: number,
  max: number
): number {
  return found ? min : Math.min(Math.max(current, min) * 2, max)
}

/** Retry state after a failure. */
export function stateOnError(
  attempts: number,
  maxAttempts: number,
  permanent: boolean
) {
  return permanent || attempts >= maxAttempts ? 'failed' : 'pending'
}

/**
 * Process an explicit cut. A `pending`/`failed` row is always written; a
 * finished row only with `force` or when `ifBetter` and the result is.
 * Otherwise nothing is written (dry run) and the report says so.
 */
export async function runCut(
  store: Store,
  deps: ProcessDeps,
  cutKey: string,
  options: CutRunOptions = {}
): Promise<CutRunReport> {
  const row = await store.getCut(cutKey)
  if (!row) throw new PermanentError(`cut not found: ${cutKey}`)
  const result = await processCut(row, deps)
  const { outcome } = result
  const open = row.status === 'pending' || row.status === 'failed'
  const better = isBetter(outcome, row)
  const write = open || options.force || (options.ifBetter && better)
  if (write) await store.finish(row.id, outcome)
  const comparison = row.lines ? compareLines(row.lines, outcome.lines) : null
  return {
    cutKey,
    written: Boolean(write),
    stored: { status: row.status, confidence: row.confidence },
    result,
    comparison,
  } // prettier-ignore
}

/** Claim and process one queued cut; false when the queue is empty. */
export async function runNext(
  store: Store,
  deps: ProcessDeps
): Promise<boolean> {
  const { config } = deps
  await store.sweep()
  const job = await store.claim()
  if (!job) return false
  deps.log?.(`claimed ${job.cutKey} (id=${job.id} attempt=${job.attempts})`)
  try {
    const { outcome, engine } = await processCut(job, deps)
    await store.finish(job.id, outcome)
    deps.log?.(
      `${job.cutKey} -> ${outcome.status} (${outcome.confidence ?? 0}) via ${engine}`
    )
  } catch (error) {
    await recordFailure(store, job, config.maxAttempts, error, deps.log)
  }
  return true
}

async function recordFailure(
  store: Store,
  job: Job,
  maxAttempts: number,
  error: unknown,
  log?: (m: string) => void
) {
  const state = stateOnError(
    job.attempts,
    maxAttempts,
    error instanceof PermanentError
  )
  const message = `${(error as Error).name}: ${(error as Error).message}`.slice(
    0,
    500
  )
  log?.(`${job.cutKey} failed (${state}): ${message}`)
  if (state === 'failed') {
    await store.finish(job.id, {
      status: 'failed',
      lines: [],
      confidence: null,
      durationMs: null,
      error: message,
    })
  } else {
    await store.release(job.id, 'pending', message)
  }
}

/** Poll the queue until `signal` aborts. */
export async function watchQueue(
  store: Store,
  deps: ProcessDeps,
  signal: AbortSignal
) {
  const { pollMinS, pollMaxS } = deps.config
  let delay = pollMinS
  while (!signal.aborted) {
    let found = false
    try {
      found = await runNext(store, deps)
    } catch (error) {
      deps.log?.(`worker cycle failed: ${(error as Error).message}`)
    }
    delay = nextDelay(delay, found, pollMinS, pollMaxS)
    if (!found) await Bun.sleep(delay * 1000)
  }
}

export type { CutRow }
