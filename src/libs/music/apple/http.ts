/**
 * Polite direct GET for the Apple lookup: fewer than 20 requests a minute,
 * `Retry-After` honoured, generic User-Agent.
 */
import { parseRetryAfter } from '../../httpError.js'
import {
  type HttpGet,
  sleep,
  transportGet,
} from '../../images/wikidata/http.js'
import type { AppleGet } from './lookup.js'

const GAP_MS = 3_100
const MAX_ATTEMPTS = 4
const BACKOFF_MS = 60_000
const USER_AGENT = 'music-metadata-backfill/1.0'

export interface AppleGetDeps {
  http?: HttpGet
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

export const createAppleGet = ({
  http = transportGet,
  sleep: wait = sleep,
  now = Date.now,
}: AppleGetDeps = {}): AppleGet => {
  let nextAt = 0
  return async (url) => {
    for (let attempt = 1; ; attempt++) {
      const pause = nextAt - now()
      if (pause > 0) await wait(pause)
      nextAt = now() + GAP_MS
      const { status, text, headers } = await http(url, {
        headers: { 'user-agent': USER_AGENT },
      })
      if (status === 200) return JSON.parse(text)
      // Apple answers 403 as well as 429 when the quota is spent.
      const retryable = status === 429 || status === 403 || status >= 500
      if (!retryable || attempt === MAX_ATTEMPTS)
        throw new Error(`apple lookup answered ${status}`)
      const after = parseRetryAfter(headers.get('retry-after'), now())
      nextAt = now() + Math.max(after ?? BACKOFF_MS * attempt, GAP_MS)
    }
  }
}
