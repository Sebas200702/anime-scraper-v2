/** `fetch` that waits out a 429 (or 503) as its `Retry-After` asks. */
import { parseRetryAfter } from '../httpError.js'

const MAX_ATTEMPTS = 4
const MAX_WAIT_MS = 120_000
const BACKOFF_MS = 15_000

export const politeFetch = async (
  url: string,
  init?: RequestInit,
  wait: (ms: number) => Promise<unknown> = Bun.sleep
): Promise<Response> => {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, init)
    if (res.status !== 429 && res.status !== 503) return res
    const after =
      parseRetryAfter(res.headers.get('retry-after'), Date.now()) ??
      BACKOFF_MS * attempt
    // A longer wait is left for the next run.
    if (attempt === MAX_ATTEMPTS || after > MAX_WAIT_MS) return res
    await wait(after)
  }
}
