import { EgressDownError } from '../egress/guard.js'
import { MANGADEX_USER_AGENT, MANGA_FETCH_TIMEOUT_MS } from './constants.js'
import type { MangaDexGuard } from './mangadex-guard.js'

const API = 'https://api.mangadex.org'
const DEFAULT_RETRY_AFTER_SECONDS = 60
const MAX_RETRY_AFTER_SECONDS = 300
/** Longest 429 wait worth sleeping through once; longer ones just fail. */
const MAX_INLINE_WAIT_SECONDS = 3

export const parseRetryAfter = (header: string | null): number => {
  const seconds = Number(header)
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return DEFAULT_RETRY_AFTER_SECONDS
  }
  return Math.min(Math.ceil(seconds), MAX_RETRY_AFTER_SECONDS)
}

export interface MangaDexClientOptions {
  readonly fetchImpl: typeof fetch
  readonly guard: MangaDexGuard
  readonly sleep?: (ms: number) => Promise<void>
}

/** Honest-UA MangaDex API client: limiter, breaker and one bounded 429 retry. */
export class MangaDexClient {
  private readonly sleep: (ms: number) => Promise<void>

  constructor(private readonly options: MangaDexClientOptions) {
    this.sleep =
      options.sleep ??
      ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  }

  async get(path: string): Promise<unknown> {
    const { guard } = this.options
    if (await guard.isBlocked())
      throw new Error('mangadex paused (breaker/429)')
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (!(await guard.acquireApiSlot())) {
        throw new Error('mangadex local rate limit')
      }
      const response = await this.request(path)
      if (response.status === 429) {
        const wait = parseRetryAfter(response.headers.get('retry-after'))
        await guard.noteRateLimited(wait)
        if (attempt === 0 && wait <= MAX_INLINE_WAIT_SECONDS) {
          await this.sleep(wait * 1000)
          continue
        }
        await guard.recordFailure()
        throw new Error(`HTTP 429 for ${path} (retry after ${wait}s)`)
      }
      if (!response.ok) {
        if (response.status >= 500 || response.status === 403) {
          await guard.recordFailure()
        }
        throw new Error(`HTTP ${response.status} for ${path}`)
      }
      await guard.recordSuccess()
      return response.json()
    }
    throw new Error('mangadex unavailable')
  }

  private async request(path: string): Promise<Response> {
    try {
      return await this.options.fetchImpl(`${API}${path}`, {
        headers: {
          'user-agent': MANGADEX_USER_AGENT,
          accept: 'application/json',
        },
        signal: AbortSignal.timeout(MANGA_FETCH_TIMEOUT_MS),
      })
    } catch (error) {
      if (!(error instanceof EgressDownError)) {
        await this.options.guard.recordFailure()
      }
      throw error
    }
  }
}
