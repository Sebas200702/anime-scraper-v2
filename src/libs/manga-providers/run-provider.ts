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

export const logProvider = (
  level: 'info' | 'warn',
  event: string,
  fields: Record<string, unknown>
): void => {
  console[level](JSON.stringify({ scope: 'manga-providers', event, ...fields }))
}

export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/**
 * Runs one provider step and turns any failure into `fallback` plus a warn
 * line. Used inside providers so they honor the never-throws contract.
 */
export const guardProvider = async <T>(
  id: string,
  step: string,
  fallback: T,
  call: () => Promise<T>
): Promise<T> => {
  try {
    return await call()
  } catch (error) {
    logProvider('warn', 'provider_step_failed', {
      provider: id,
      step,
      error: errorMessage(error),
    })
    return fallback
  }
}
