/**
 * Pool de proxies para Kitsu: **una request en vuelo por proxy** y nunca una
 * salida directa. El ritmo por IP lo pone el `RateGate` (`host|proxy`) del
 * cliente; aquí solo se reparte el trabajo, se aparta al proxy que recibe 429
 * y se retira el que acumula 403/407/429 seguidos.
 */

export interface ProxySource {
  /** Todos los proxies del pool. */
  all: () => string[]
  /** Los que no están en cooldown del `proxyManager`. */
  available: () => string[]
  reportFailure: (url: string) => void
  reportSuccess: (url: string) => void
}

export interface ProxyPoolOptions {
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  /** Rechazos seguidos (403/407/429) tras los que se retira el proxy. */
  retireAfter?: number
  /** Espera entre intentos cuando no hay proxy libre. */
  idleMs?: number
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export class ProxyPool {
  private readonly busy = new Set<string>()
  private readonly retired = new Set<string>()
  private readonly strikes = new Map<string, number>()
  private readonly coolUntil = new Map<string, number>()
  private readonly lastUsed = new Map<string, number>()
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly retireAfter: number
  private readonly idleMs: number

  constructor(
    private readonly source: ProxySource,
    options: ProxyPoolOptions = {}
  ) {
    this.now = options.now ?? Date.now
    this.sleep = options.sleep ?? realSleep
    this.retireAfter = options.retireAfter ?? 3
    this.idleMs = options.idleMs ?? 100
  }

  private pickFree(): string | undefined {
    const now = this.now()
    let best: string | undefined
    for (const url of this.source.available()) {
      if (this.busy.has(url) || this.retired.has(url)) continue
      if ((this.coolUntil.get(url) ?? 0) > now) continue
      if (
        best === undefined ||
        (this.lastUsed.get(url) ?? 0) < (this.lastUsed.get(best) ?? 0)
      )
        best = url
    }
    return best
  }

  /**
   * Reserva un proxy libre (el menos usado). Si no hay, espera y reintenta:
   * nunca devuelve `null` ni sale directo. Lanza solo si todos se retiraron.
   */
  async checkout(): Promise<string> {
    for (;;) {
      const all = this.source.all()
      if (all.length === 0) throw new Error('kitsu: el pool no tiene proxies')
      if (all.every((url) => this.retired.has(url)))
        throw new Error('kitsu: todos los proxies fueron retirados')
      const url = this.pickFree()
      if (url) {
        this.busy.add(url)
        this.lastUsed.set(url, this.now())
        return url
      }
      await this.sleep(this.idleMs)
    }
  }

  release(url: string): void {
    this.busy.delete(url)
  }

  succeed(url: string): void {
    this.strikes.delete(url)
    this.source.reportSuccess(url)
  }

  /** Fallo de red/5xx: cooldown corto del `proxyManager`. */
  fail(url: string): void {
    this.source.reportFailure(url)
  }

  /**
   * 403/407/429: aparta el proxy `cooldownMs` y, a la `retireAfter`-ésima vez
   * seguida, lo retira. Devuelve si quedó retirado.
   */
  reject(url: string, cooldownMs: number): boolean {
    this.coolUntil.set(url, this.now() + cooldownMs)
    const count = (this.strikes.get(url) ?? 0) + 1
    this.strikes.set(url, count)
    if (count >= this.retireAfter) this.retired.add(url)
    return this.retired.has(url)
  }

  get retiredCount(): number {
    return this.retired.size
  }

  get size(): number {
    return this.source.all().length
  }
}

interface ProxyManagerLike {
  proxies: { url: string }[]
  getAvailableProxies: () => { url: string }[]
  reportFailure: (url: string) => void
  reportSuccess: (url: string) => void
}

/** Adapta el `proxyManager` del scraper a `ProxySource`. */
export const fromProxyManager = (manager: ProxyManagerLike): ProxySource => ({
  all: () => manager.proxies.map((p) => p.url),
  available: () => manager.getAvailableProxies().map((p) => p.url),
  reportFailure: (url) => manager.reportFailure(url),
  reportSuccess: (url) => manager.reportSuccess(url),
})
