import type { EgressGuard } from './guard.js'

export interface TunnelMonitorOptions {
  /** Proxy that requests on this line must use. */
  readonly proxyUrl?: () => string
  /** `true` when a real request makes it through the tunnel. */
  readonly probe: () => Promise<boolean>
  /** (Re)starts the tunnel on an endpoint. Omit for an external proxy. */
  readonly launch?: (endpoint: string) => Promise<void>
  readonly endpoints?: readonly string[]
  readonly log?: (event: string, data: Record<string, unknown>) => void
  readonly checkIntervalMs?: number
  /** How long a restarted tunnel may take to answer. */
  readonly settleMs?: number
  /** Pause after every endpoint failed. */
  readonly retryDelayMs?: number
  /** How long a request waits for a tunnel that is coming up. */
  readonly readyWaitMs?: number
}

export interface TunnelStatus {
  readonly up: boolean
  readonly endpoint: string | null
  readonly restarts: number
  /** Times a working tunnel went down; 0 and down = it never worked. */
  readonly outages: number
  readonly since: string
}

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

/**
 * Keeps the egress tunnel alive: probes it with real traffic, and when it dies
 * restarts it, first on the same endpoint and then on the next ones.
 */
export class TunnelMonitor implements EgressGuard {
  private up = false
  private stopped = false
  private since = new Date()
  private restarts = 0
  private outages = 0
  private index = 0
  private probing: Promise<boolean> | undefined
  private wake: (() => void) | undefined
  private readonly waiting = new Set<() => void>()

  constructor(private readonly options: TunnelMonitorOptions) {}

  get proxyUrl(): string | undefined {
    return this.options.proxyUrl?.()
  }

  start(): void {
    void this.run()
  }

  stop(): void {
    this.stopped = true
    this.wake?.()
  }

  status(): TunnelStatus {
    return {
      up: this.up,
      endpoint: this.options.endpoints?.[this.index] ?? null,
      restarts: this.restarts,
      outages: this.outages,
      since: this.since.toISOString(),
    }
  }

  async ready(): Promise<boolean> {
    if (this.up) return true
    let notify!: () => void
    const recovered = new Promise<void>((done) => {
      notify = done
    })
    this.waiting.add(notify)
    await Promise.race([recovered, pause(this.options.readyWaitMs ?? 3_000)])
    this.waiting.delete(notify)
    return this.up
  }

  async confirm(): Promise<boolean> {
    if (!this.up) return false
    const alive = await this.probe()
    if (!alive && this.up) {
      this.mark(false)
      this.wake?.()
    }
    return alive
  }

  /** Concurrent callers share one probe. */
  private probe(): Promise<boolean> {
    this.probing ??= this.options
      .probe()
      .catch(() => false)
      .finally(() => {
        this.probing = undefined
      })
    return this.probing
  }

  private mark(up: boolean): void {
    if (this.up === up) return
    this.up = up
    if (!up) this.outages += 1
    this.since = new Date()
    this.options.log?.(up ? 'up' : 'down', { ...this.status() })
    if (up) for (const notify of this.waiting) notify()
  }

  private async run(): Promise<void> {
    if (this.options.launch) await this.launch()
    while (!this.stopped) {
      if (await this.isAlive()) {
        this.mark(true)
        await this.sleep(this.options.checkIntervalMs ?? 30_000)
      } else {
        this.mark(false)
        await this.recover()
      }
    }
  }

  /** A working tunnel gets a second chance; a new one, time to settle. */
  private async isAlive(): Promise<boolean> {
    if (this.up) return (await this.probe()) || (await this.probe())
    const deadline = Date.now() + (this.options.settleMs ?? 8_000)
    while (!this.stopped) {
      if (await this.probe()) return true
      if (Date.now() >= deadline) return false
      await pause(Math.min(500, this.options.settleMs ?? 500))
    }
    return false
  }

  private async recover(): Promise<void> {
    const retryDelayMs = this.options.retryDelayMs ?? 15_000
    if (!this.options.launch) return this.sleep(retryDelayMs)
    const total = this.options.endpoints?.length ?? 1
    for (let step = 0; step < total && !this.stopped; step += 1) {
      if (step > 0) this.index = (this.index + 1) % total
      this.restarts += 1
      await this.launch()
      if (await this.isAlive()) return
    }
    this.options.log?.('still_down', { ...this.status() })
    await this.sleep(retryDelayMs)
  }

  private async launch(): Promise<void> {
    const endpoint = this.options.endpoints?.[this.index] ?? ''
    try {
      await this.options.launch?.(endpoint)
    } catch (error) {
      this.options.log?.('launch_failed', {
        endpoint,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  private async sleep(ms: number): Promise<void> {
    if (this.stopped) return
    await Promise.race([
      pause(ms),
      new Promise<void>((done) => {
        this.wake = done
      }),
    ])
    this.wake = undefined
  }
}
