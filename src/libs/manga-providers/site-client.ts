import { EgressDownError } from '../egress/guard.js'
import { createProviderFetch } from '../video-providers/provider-proxy.js'
import { BROWSER_USER_AGENT, MANGA_FETCH_TIMEOUT_MS } from './constants.js'
import { MinIntervalGate } from './http.js'
import { createDefaultStore } from './kv-store-redis.js'
import type { KeyValueStore } from './kv-store.js'
import { parseRetryAfter } from './mangadex-client.js'

const FAILURE_THRESHOLD = 5
const FAILURE_WINDOW_SECONDS = 300
const BREAKER_COOLDOWN_SECONDS = 30 * 60
const DEFAULT_INTERVAL_MS = 1100
const DISABLED = new Set(['0', 'false', 'off', 'no'])

/** Kill switch: `MANGA_<NAME>_ENABLED=0|false|off|no` disables a source. */
export const isSourceEnabled = (
  name: string,
  env: Record<string, string | undefined> = process.env
): boolean =>
  !DISABLED.has(env[`MANGA_${name}_ENABLED`]?.trim().toLowerCase() ?? '')

export interface SiteClientOptions {
  readonly id: string
  readonly fetchImpl?: typeof fetch
  readonly store?: KeyValueStore
  readonly intervalMs?: number
  readonly headers?: Readonly<Record<string, string>>
}

export interface SiteRequest {
  readonly method?: 'GET' | 'POST'
  readonly body?: string
  readonly headers?: Readonly<Record<string, string>>
}

/**
 * Polite HTTP for an HTML/JSON source: >= 1 req/s per host, a 429 cooldown and
 * a 30 min circuit breaker (5 server-side failures in 5 min), with state in
 * the shared store so every scraper instance backs off together.
 */
export class SiteClient {
  private readonly fetchImpl: typeof fetch
  private readonly store: KeyValueStore
  private readonly intervalMs: number
  private readonly gates = new Map<string, MinIntervalGate>()

  constructor(private readonly options: SiteClientOptions) {
    this.fetchImpl = options.fetchImpl ?? createProviderFetch()
    this.store = options.store ?? createDefaultStore()
    this.intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS
  }

  private key(name: string): string {
    return `manga:${this.options.id}:v1:${name}`
  }

  private async failed(): Promise<void> {
    const count = await this.store.increment(
      this.key('failures'),
      FAILURE_WINDOW_SECONDS
    )
    if (count >= FAILURE_THRESHOLD) {
      await this.store.set(this.key('breaker'), '1', BREAKER_COOLDOWN_SECONDS)
    }
  }

  async text(url: string, request: SiteRequest = {}): Promise<string> {
    const [breaker, cooldown] = await Promise.all([
      this.store.get(this.key('breaker')),
      this.store.get(this.key('cooldown')),
    ])
    if (breaker !== undefined || cooldown !== undefined) {
      throw new Error(`${this.options.id} paused (breaker/429)`)
    }
    const host = new URL(url).host
    let gate = this.gates.get(host)
    if (gate === undefined) {
      gate = new MinIntervalGate(this.intervalMs)
      this.gates.set(host, gate)
    }
    await gate.wait()
    let response: Response
    try {
      response = await this.fetchImpl(url, {
        method: request.method ?? 'GET',
        ...(request.body === undefined ? {} : { body: request.body }),
        headers: {
          'user-agent': BROWSER_USER_AGENT,
          ...this.options.headers,
          ...request.headers,
        },
        signal: AbortSignal.timeout(MANGA_FETCH_TIMEOUT_MS),
      })
    } catch (error) {
      if (!(error instanceof EgressDownError)) await this.failed()
      throw error
    }
    if (response.status === 429) {
      const wait = parseRetryAfter(response.headers.get('retry-after'))
      await this.store.set(this.key('cooldown'), '1', wait)
      throw new Error(`HTTP 429 for ${url}`)
    }
    if (!response.ok) {
      if (response.status >= 500 || response.status === 403) await this.failed()
      throw new Error(`HTTP ${response.status} for ${url}`)
    }
    await this.store.set(this.key('failures'), '0', FAILURE_WINDOW_SECONDS)
    return response.text()
  }

  async json(url: string, request?: SiteRequest): Promise<unknown> {
    return JSON.parse(await this.text(url, request))
  }
}
