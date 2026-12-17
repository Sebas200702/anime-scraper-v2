import type { EgressGuard } from './guard.js'
import type { TunnelMonitor, TunnelStatus } from './tunnel-monitor.js'

export interface FailoverStatus extends TunnelStatus {
  /** Line in use now; `null` when both are down. */
  readonly via: 'primary' | 'fallback' | null
  readonly primary: TunnelStatus
  readonly fallback: TunnelStatus
}

/**
 * Sends provider traffic through the primary line (WARP) while it works and
 * through the fallback while it does not. Each line is watched on its own, so
 * traffic returns to the primary as soon as it recovers.
 */
export class FailoverGuard implements EgressGuard {
  constructor(
    private readonly primary: TunnelMonitor,
    private readonly fallback: TunnelMonitor
  ) {}

  /** The line a new request must use. */
  route(): TunnelMonitor {
    return !this.primary.status().up && this.fallback.status().up
      ? this.fallback
      : this.primary
  }

  async ready(): Promise<boolean> {
    if (this.route().status().up) return true
    const recovered = [this.primary, this.fallback].map(async (line) => {
      if (!(await line.ready())) throw new Error('line down')
      return true
    })
    return Promise.any(recovered).catch(() => false)
  }

  confirm(): Promise<boolean> {
    return this.route().confirm()
  }

  status(): FailoverStatus {
    const primary = this.primary.status()
    const fallback = this.fallback.status()
    const via = primary.up ? 'primary' : fallback.up ? 'fallback' : null
    const current = via === 'fallback' ? fallback : primary
    // Both down: the outage starts when the last one fell.
    const since =
      via === null && fallback.since > primary.since
        ? fallback.since
        : current.since
    return {
      ...current,
      since,
      outages: primary.outages + fallback.outages,
      via,
      primary,
      fallback,
    }
  }
}
