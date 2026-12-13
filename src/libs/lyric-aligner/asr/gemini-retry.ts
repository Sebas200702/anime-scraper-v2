/**
 * @module lyric-aligner/asr/gemini-retry
 * Retry timing of rate-limited Gemini requests: the server's `Retry-After`
 * hint when present, otherwise exponential backoff.
 */

/** Waits before retry 1, 2 and 3 of a 429/503 without a server hint. */
export const BACKOFF_MS = [30_000, 60_000, 120_000]
export const MAX_RETRIES = BACKOFF_MS.length
/** Upper bound for any single wait, whatever the server asks. */
export const MAX_WAIT_MS = 600_000

const headerOf = (error: unknown): string | undefined => {
  const source = error as {
    headers?: unknown
    response?: { headers?: unknown }
  }
  for (const headers of [source.headers, source.response?.headers]) {
    if (!headers) continue
    const get = (headers as { get?: (name: string) => string | null }).get
    const value =
      typeof get === 'function'
        ? get.call(headers, 'retry-after')
        : (headers as Record<string, unknown>)['retry-after']
    if (typeof value === 'string' || typeof value === 'number')
      return String(value)
  }
  return undefined
}

/** Milliseconds the server asked to wait (header or `retryDelay` body). */
export function retryAfterMs(
  error: unknown,
  now: () => number = Date.now
): number | undefined {
  const header = headerOf(error)
  if (header !== undefined) {
    const seconds = Number(header)
    if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000
    const date = Date.parse(header)
    if (Number.isFinite(date)) return Math.max(0, date - now())
  }
  const body = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(
    (error as Error)?.message ?? ''
  )
  return body?.[1] ? Number(body[1]) * 1000 : undefined
}

/** Wait before retry number `attempt` (0-based), capped at `MAX_WAIT_MS`. */
export function backoffMs(attempt: number, hint?: number): number {
  const base = hint ?? BACKOFF_MS[attempt] ?? BACKOFF_MS.at(-1) ?? 0
  return Math.min(base, MAX_WAIT_MS)
}
