/** Rejects after `ms`; the pending work is left to finish and is ignored. */
export const withDeadline = <T>(
  id: string,
  ms: number,
  work: Promise<T>
): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`provider ${id} exceeded ${ms}ms`)),
      ms
    )
  })
  work.catch(() => undefined)
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer))
}

/** Same structured log line as the source registry. */
export const logProvider = (
  level: 'info' | 'warn',
  event: string,
  fields: Record<string, unknown>
): void => {
  console[level](JSON.stringify({ scope: 'music-providers', event, ...fields }))
}

export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** Runs one provider call under a deadline; returns `undefined` on failure. */
export const settleProvider = async <T>(
  id: string,
  musicId: number,
  deadlineMs: number,
  call: () => Promise<T>
): Promise<T | undefined> => {
  const startedAt = Date.now()
  try {
    const value = await withDeadline(
      id,
      deadlineMs,
      Promise.resolve().then(call)
    )
    logProvider('info', 'provider_done', {
      provider: id,
      musicId,
      ms: Date.now() - startedAt,
    })
    return value
  } catch (error) {
    logProvider('warn', 'provider_failed', {
      provider: id,
      musicId,
      error: errorMessage(error),
      ms: Date.now() - startedAt,
    })
    return undefined
  }
}
