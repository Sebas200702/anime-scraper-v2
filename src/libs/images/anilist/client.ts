import type { TransportRequest, TransportResponse } from '../../transport.js'
import { send as defaultSend } from '../../transport.js'
import {
  DEFAULT_CACHE_DIR,
  cacheKey,
  readCached,
  writeCached,
} from './cache.js'
import type { PacedProxyPool } from './pool.js'
import type { GraphqlPayload } from './types.js'

const ANILIST_URL = 'https://graphql.anilist.co'
const DEFAULT_RETRY_AFTER_MS = 60_000
const MAX_RETRY_AFTER_MS = 5 * 60_000

export interface AnilistClientOptions {
  pool: PacedProxyPool
  cacheDir?: string
  maxAttempts?: number
  timeoutMs?: number
  send?: (req: TransportRequest) => Promise<
    Pick<TransportResponse, 'status' | 'text'> & {
      headers: { get(name: string): string | null }
    }
  >
}

export interface QueryResult {
  data: unknown
  errors?: unknown
  fromCache: boolean
}

export class AnilistRequestError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AnilistRequestError'
  }
}

const parseRetryAfterMs = (value: string | null): number => {
  const seconds = Number(value)
  if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_RETRY_AFTER_MS
  return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS)
}

const parseBody = (text: string): GraphqlPayload | null => {
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed && typeof parsed === 'object'
      ? (parsed as GraphqlPayload)
      : null
  } catch {
    return null
  }
}

/** GraphQL POST through the paced proxy pool, with a raw-response cache. */
export class AnilistClient {
  private readonly pool: PacedProxyPool
  private readonly cacheDir: string
  private readonly maxAttempts: number
  private readonly timeoutMs: number
  private readonly send: NonNullable<AnilistClientOptions['send']>

  /** Requests that hit the network (not the cache). */
  requests = 0
  cacheHits = 0

  constructor(options: AnilistClientOptions) {
    this.pool = options.pool
    this.cacheDir = options.cacheDir ?? DEFAULT_CACHE_DIR
    this.maxAttempts = options.maxAttempts ?? 6
    this.timeoutMs = options.timeoutMs ?? 20_000
    this.send = options.send ?? defaultSend
  }

  async query(
    kind: string,
    query: string,
    variables: Record<string, unknown>
  ): Promise<QueryResult> {
    const key = cacheKey(query, variables)
    const cached = (await readCached(this.cacheDir, kind, key)) as
      | GraphqlPayload
      | undefined
    if (cached) {
      this.cacheHits++
      return {
        data: cached.data ?? null,
        errors: cached.errors,
        fromCache: true,
      }
    }

    let lastError = 'no attempt made'
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      const lease = await this.pool.acquire()
      this.requests++
      try {
        const response = await this.send({
          url: ANILIST_URL,
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
            'user-agent':
              'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36',
          },
          body: JSON.stringify({ query, variables }),
          proxy: lease.url,
          headersTimeoutMs: this.timeoutMs,
          bodyTimeoutMs: this.timeoutMs,
          signal: AbortSignal.timeout(this.timeoutMs),
        })

        if (response.status === 429) {
          lease.rateLimited(
            parseRetryAfterMs(response.headers.get('retry-after'))
          )
          lastError = 'HTTP 429'
          continue
        }
        const body = parseBody(response.text)
        if ((response.status === 200 || response.status === 404) && body) {
          lease.ok()
          await writeCached(this.cacheDir, kind, key, body)
          return {
            data: body.data ?? null,
            errors: body.errors,
            fromCache: false,
          }
        }
        if (response.status === 403 || response.status === 407) {
          lease.refused()
          lastError = `HTTP ${response.status}`
          continue
        }
        // 5xx or a body that is not GraphQL JSON.
        lease.failed()
        lastError = `HTTP ${response.status}`
      } catch (error) {
        lease.failed()
        lastError = error instanceof Error ? error.message : String(error)
      }
    }
    throw new AnilistRequestError(
      `AniList ${kind} request failed: ${lastError}`
    )
  }
}
