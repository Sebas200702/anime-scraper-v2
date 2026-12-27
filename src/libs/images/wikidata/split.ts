import { isTransientError } from './client.js'

/** Smallest chunk a failing query is split down to. */
export const MIN_SPLIT_IDS = 50

export interface SplitHandlers<T, R> {
  run(part: T[]): Promise<R>
  done(part: T[], result: R): Promise<void>
  onSplit(part: T[]): void
  onSkip(part: T[], error: unknown): void
}

/**
 * Runs one chunk; a transient failure splits it in halves (down to
 * `MIN_SPLIT_IDS`), then skips it. Anything else is rethrown.
 */
export const runSplitting = async <T, R>(
  part: T[],
  handlers: SplitHandlers<T, R>
): Promise<void> => {
  let result: R
  try {
    result = await handlers.run(part)
  } catch (error) {
    if (!isTransientError(error)) throw error
    if (part.length <= MIN_SPLIT_IDS * 2 - 1) {
      handlers.onSkip(part, error)
      return
    }
    const mid = Math.ceil(part.length / 2)
    handlers.onSplit(part)
    await runSplitting(part.slice(0, mid), handlers)
    await runSplitting(part.slice(mid), handlers)
    return
  }
  await handlers.done(part, result)
}
