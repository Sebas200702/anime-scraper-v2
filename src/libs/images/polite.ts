/**
 * `fetch` that waits out a 429 (or 503) as its `Retry-After` asks, each
 * attempt with its own timeout. A longer wait than the cap returns the answer:
 * the caller fails and the next run asks again.
 */
import { parseRetryAfter } from '../httpError.js'

const MAX_ATTEMPTS = 4
const MAX_WAIT_MS = 120_000
const BACKOFF_MS = 15_000

export const politeFetch = async (
  url: string,
  init?: RequestInit,
  wait: (ms: number) => Promise<unknown> = Bun.sleep,
  timeoutMs = 30_000,
  /** Asked before each new attempt; `false` returns the refusal. */
  retry?: (afterMs: number, status: number) => Promise<boolean>
): Promise<Response> => {
  for (let attempt = 1; ; attempt++) {
    const signal = AbortSignal.timeout(timeoutMs)
    const res = await fetch(url, { ...init, signal })
    if (res.status !== 429 && res.status !== 503) return res
    const after =
      parseRetryAfter(res.headers.get('retry-after'), Date.now()) ??
      BACKOFF_MS * attempt
    if (attempt === MAX_ATTEMPTS || after > MAX_WAIT_MS) return res
    if (retry && !(await retry(after, res.status))) return res
    await wait(after)
  }
}
