/** Statuses that say "try again later", not "this proxy or we are banned". */
export const isTransientStatus = (status: number): boolean =>
  status === 408 || status === 425 || status >= 500

/** Consecutive failed targets that stop the run (provider is really down). */
export const MAX_FAILURE_STREAK = 200

/** Transient failure that survived every retry: only that target fails. */
export class TransientProviderError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TransientProviderError'
  }
}

export class FailureStreakError extends Error {
  constructor(streak: number, last: unknown) {
    super(
      `${streak} targets failed in a row (last: ${last instanceof Error ? last.message : last}); stopping`
    )
    this.name = 'FailureStreakError'
  }
}
