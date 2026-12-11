import { PROXY_MIN_GAP_MS } from './constants.js'

export type ProxyOutcome = 'ok' | 'rate_limited' | 'blocked' | 'fault'

export interface PacerOptions {
  /** Minimum gap between two requests through the same proxy. */
  gapMs?: number
  /** Max requests in flight per proxy (default 1). */
  perProxy?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

interface ProxySlot {
  nextAt: number
  retiredUntil: number
  strikes: number
  /** Requests in flight on this proxy: released by `report`. */
  inflight: number
}

const RETIRE_MS: Record<'rate_limited' | 'blocked' | 'fault', number> = {
  rate_limited: 5 * 60_000,
  blocked: 15 * 60_000,
  fault: 30_000,
}
/** Consecutive 403/429 on one proxy before it is dropped for the whole run. */
const MAX_STRIKES = 3
const BUSY_POLL_MS = 25

/**
 * Hands out proxies from a pool, up to `perProxy` requests in flight per proxy, starts at least `gapMs` apart, and
 * retires the ones MAL throttles (429) or blocks (403): temporarily at first,
 * for the rest of the run after repeated bans.
 */
export class ProxyPacer {
  private readonly slots = new Map<string, ProxySlot>()
  private readonly gapMs: number
  private readonly perProxy: number
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private banStreak = 0

  constructor(proxies: string[], options: PacerOptions = {}) {
    this.gapMs = options.gapMs ?? PROXY_MIN_GAP_MS
    this.perProxy = Math.max(1, options.perProxy ?? 1)
    this.now = options.now ?? Date.now
    this.sleep =
      options.sleep ??
      ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    for (const url of proxies)
      this.slots.set(url, {
        nextAt: 0,
        retiredUntil: 0,
        strikes: 0,
        inflight: 0,
      })
  }

  /** Next proxy, waiting for its slot; `null` once every proxy is retired. */
  async acquire(): Promise<string | null> {
    for (;;) {
      const now = this.now()
      let best: [string, ProxySlot] | undefined
      let earliestReturn = Number.POSITIVE_INFINITY
      let sawBusy = false
      for (const entry of this.slots) {
        const [, slot] = entry
        if (slot.retiredUntil > now) {
          earliestReturn = Math.min(earliestReturn, slot.retiredUntil)
          continue
        }
        if (slot.inflight >= this.perProxy) {
          sawBusy = true
          continue
        }
        if (
          !best ||
          slot.inflight < best[1].inflight ||
          (slot.inflight === best[1].inflight && slot.nextAt < best[1].nextAt)
        )
          best = entry
      }

      if (best) {
        const [url, slot] = best
        const start = Math.max(now, slot.nextAt)
        slot.nextAt = start + this.gapMs
        slot.inflight++
        if (start > now) await this.sleep(start - now)
        return url
      }
      if (sawBusy) {
        await this.sleep(BUSY_POLL_MS)
        continue
      }
      if (!Number.isFinite(earliestReturn)) return null
      await this.sleep(Math.max(1, earliestReturn - now))
    }
  }

  report(proxy: string, outcome: ProxyOutcome): void {
    const slot = this.slots.get(proxy)
    if (!slot) return
    slot.inflight = Math.max(0, slot.inflight - 1)
    if (outcome === 'ok') {
      slot.strikes = 0
      this.banStreak = 0
      return
    }
    const isBan = outcome !== 'fault'
    if (isBan) {
      slot.strikes++
      this.banStreak++
    }
    slot.retiredUntil =
      isBan && slot.strikes >= MAX_STRIKES
        ? Number.POSITIVE_INFINITY
        : this.now() + RETIRE_MS[outcome]
  }

  stats() {
    const now = this.now()
    let retired = 0
    let cooling = 0
    for (const slot of this.slots.values()) {
      if (slot.retiredUntil === Number.POSITIVE_INFINITY) retired++
      else if (slot.retiredUntil > now) cooling++
    }
    return {
      total: this.slots.size,
      retired,
      cooling,
      banStreak: this.banStreak,
    }
  }
}
