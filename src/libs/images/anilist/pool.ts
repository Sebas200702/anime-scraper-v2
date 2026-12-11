/**
 * One-request-per-proxy rotation over the shared proxy pool. AniList allows 30
 * requests/min per IP, so every proxy has at most ONE request in flight and
 * its own quota in the shared `RateGate` (key `host|proxy`). A 429 pauses only
 * that proxy for its `Retry-After`; proxies that keep answering 403/407/429 (or
 * failing) are retired and the run continues with the rest.
 *
 * Never sends direct: with no usable proxy it waits, and an empty or fully
 * retired pool is an error (`PoolExhaustedError`).
 */
import { RateGate, type RateLimits, proxyKey } from '../../../core/rateGate.js'

export const ANILIST_HOST = 'graphql.anilist.co'
/** Under AniList's 30/min per IP. */
export const ANILIST_LIMITS: RateLimits = { perSecond: 1, perMinute: 28 }

export interface PoolOptions {
  gate?: RateGate
  limits?: RateLimits
  /** Consecutive 403/407/429 before a proxy is retired. */
  maxStrikes?: number
  /** Consecutive timeouts/network/5xx before a proxy is retired. */
  maxFailures?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

interface Entry {
  url: string
  inFlight: boolean
  lastUsed: number
  strikes: number
  failures: number
  dead: boolean
}

export interface ProxyLease {
  /** Proxy URL: always set, requests are never direct. */
  url: string
  ok(): void
  /** 429 (with `Retry-After`): pauses this proxy; counts a strike. */
  rateLimited(retryAfterMs: number): void
  /** 403/407: the proxy is refused; counts a strike. */
  refused(): void
  /** Timeout, network error or 5xx. */
  failed(): void
}

export class PoolExhaustedError extends Error {
  constructor() {
    super('every AniList proxy is retired (or none were loaded)')
    this.name = 'PoolExhaustedError'
  }
}

export class PacedProxyPool {
  private readonly entries: Entry[]
  private readonly gate: RateGate
  private readonly limits: RateLimits
  private readonly maxStrikes: number
  private readonly maxFailures: number
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>

  constructor(proxies: string[], options: PoolOptions = {}) {
    if (proxies.length === 0) throw new PoolExhaustedError()
    this.now = options.now ?? Date.now
    this.sleep =
      options.sleep ??
      ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.gate =
      options.gate ?? new RateGate({ now: this.now, sleep: this.sleep })
    this.limits = options.limits ?? ANILIST_LIMITS
    this.maxStrikes = options.maxStrikes ?? 3
    this.maxFailures = options.maxFailures ?? 6
    this.entries = proxies.map((url) => ({
      url,
      inFlight: false,
      lastUsed: 0,
      strikes: 0,
      failures: 0,
      dead: false,
    }))
  }

  aliveCount(): number {
    return this.entries.filter((e) => !e.dead).length
  }

  /** Reserves the least recently used idle proxy and waits for its quota. */
  async acquire(): Promise<ProxyLease> {
    for (;;) {
      if (this.aliveCount() === 0) throw new PoolExhaustedError()
      let best: Entry | undefined
      let bestPause = Number.POSITIVE_INFINITY
      for (const entry of this.entries) {
        if (entry.dead || entry.inFlight) continue
        // Prefer a proxy that is not paused by a Retry-After; then the LRU one.
        const pause = this.gate.snapshot(
          proxyKey(ANILIST_HOST, entry.url)
        ).pausedMs
        if (
          !best ||
          pause < bestPause ||
          (pause === bestPause && entry.lastUsed < best.lastUsed)
        ) {
          best = entry
          bestPause = pause
        }
      }
      if (!best) {
        // Every live proxy is busy: wait, never fall back to a direct request.
        await this.sleep(25)
        continue
      }
      best.inFlight = true
      best.lastUsed = this.now()
      await this.gate.acquire(proxyKey(ANILIST_HOST, best.url), this.limits)
      return this.lease(best)
    }
  }

  private lease(entry: Entry): ProxyLease {
    const key = proxyKey(ANILIST_HOST, entry.url)
    const release = () => {
      entry.inFlight = false
    }
    const strike = () => {
      entry.strikes++
      if (entry.strikes >= this.maxStrikes) entry.dead = true
    }
    return {
      url: entry.url,
      ok: () => {
        entry.strikes = 0
        entry.failures = 0
        release()
      },
      rateLimited: (retryAfterMs) => {
        this.gate.pause(key, retryAfterMs)
        strike()
        release()
      },
      refused: () => {
        strike()
        release()
      },
      failed: () => {
        entry.failures++
        if (entry.failures >= this.maxFailures) entry.dead = true
        release()
      },
    }
  }
}
