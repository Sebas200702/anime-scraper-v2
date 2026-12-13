import { type KeyValueStore, createMemoryStore } from './kv-store.js'

const PREFIX = 'mangadex:v1'
const API_PER_SECOND = 5
const AT_HOME_PER_MINUTE = 40
const FAILURE_THRESHOLD = 5
const FAILURE_WINDOW_SECONDS = 300
const BREAKER_COOLDOWN_SECONDS = 30 * 60
const MAX_SLOT_ATTEMPTS = 3

const DISABLED = new Set(['0', 'false', 'off', 'no'])

/** Kill switch: `MANGA_MANGADEX_ENABLED=0|false|off|no` disables it; default on. */
export const isMangaDexEnabled = (
  env: Record<string, string | undefined> = process.env
): boolean =>
  !DISABLED.has(env.MANGA_MANGADEX_ENABLED?.trim().toLowerCase() ?? '')

export interface MangaDexGuardOptions {
  readonly store?: KeyValueStore
  readonly now?: () => number
  readonly sleep?: (ms: number) => Promise<void>
  readonly apiPerSecond?: number
  readonly atHomePerMinute?: number
}

/**
 * Shared MangaDex protection: 5 req/s API limiter, 40/min at-home budget,
 * a 429 cooldown and a 30 min circuit breaker. All state lives in the store,
 * so with Dragonfly every scraper instance obeys one budget.
 */
export class MangaDexGuard {
  private readonly store: KeyValueStore
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly apiPerSecond: number
  private readonly atHomePerMinute: number

  constructor(options: MangaDexGuardOptions = {}) {
    this.store = options.store ?? createMemoryStore()
    this.now = options.now ?? (() => Date.now())
    this.sleep =
      options.sleep ??
      ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.apiPerSecond = options.apiPerSecond ?? API_PER_SECOND
    this.atHomePerMinute = options.atHomePerMinute ?? AT_HOME_PER_MINUTE
  }

  /** True while the breaker is open or MangaDex asked us to back off. */
  async isBlocked(): Promise<boolean> {
    const [breaker, cooldown] = await Promise.all([
      this.store.get(`${PREFIX}:breaker`),
      this.store.get(`${PREFIX}:cooldown`),
    ])
    return breaker !== undefined || cooldown !== undefined
  }

  /** Waits for a free request slot in the current second; `false` if none. */
  async acquireApiSlot(): Promise<boolean> {
    for (let attempt = 0; attempt < MAX_SLOT_ATTEMPTS; attempt += 1) {
      const second = Math.floor(this.now() / 1000)
      const used = await this.store.increment(`${PREFIX}:rl:api:${second}`, 2)
      if (used <= this.apiPerSecond) return true
      await this.sleep(1000 - (this.now() % 1000) + 5)
    }
    return false
  }

  async takeAtHome(): Promise<boolean> {
    const minute = Math.floor(this.now() / 60_000)
    const used = await this.store.increment(`${PREFIX}:rl:home:${minute}`, 120)
    return used <= this.atHomePerMinute
  }

  /** 429: pause every instance for `seconds` (from `Retry-After`). */
  async noteRateLimited(seconds: number): Promise<void> {
    await this.store.set(`${PREFIX}:cooldown`, '1', Math.max(1, seconds))
  }

  async recordFailure(): Promise<void> {
    const failures = await this.store.increment(
      `${PREFIX}:failures`,
      FAILURE_WINDOW_SECONDS
    )
    if (failures >= FAILURE_THRESHOLD) {
      await this.store.set(`${PREFIX}:breaker`, '1', BREAKER_COOLDOWN_SECONDS)
    }
  }

  async recordSuccess(): Promise<void> {
    await this.store.set(`${PREFIX}:failures`, '0', FAILURE_WINDOW_SECONDS)
  }
}
