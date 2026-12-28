import fs from 'node:fs/promises'
import type { ProxyState } from 'types/index.js'
import { CONFIG } from '../config/config.js'
import { normalizeProxy } from '../libs/transport.js'

const PROXIES_FILE = './proxies.json'
/** Cuánto queda fuera un proxy que respondió 407. */
const REFUSED_COOLDOWN_MS = 10 * 60_000

const loadRawProxies = async (): Promise<string[]> => {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(PROXIES_FILE, 'utf-8'))
    if (!Array.isArray(parsed)) return []
    return parsed.filter((entry): entry is string => typeof entry === 'string')
  } catch (error: any) {
    // Sin archivo (o inválido) se corre directo: degradar, no romper el arranque.
    console.warn(
      `📡 ${PROXIES_FILE} no disponible (${error?.message ?? error}); se correrá sin proxies`
    )
    return []
  }
}

const rawProxies = await loadRawProxies()

export const proxyManager = {
  proxies: [] as ProxyState[],
  initialized: false,

  init() {
    if (this.initialized) return
    this.initialized = true

    const credentials = { user: CONFIG.PROXY_USER, pass: CONFIG.PROXY_PASS }
    const normalized: string[] = []
    for (const entry of rawProxies) {
      const url = normalizeProxy(entry, credentials)
      if (url) normalized.push(url)
    }

    const skipped = rawProxies.length - normalized.length
    console.log(
      `📡 Loaded ${normalized.length} proxies${skipped > 0 ? ` (${skipped} entradas inválidas ignoradas)` : ''}`
    )
    this.proxies = normalized.map((url) => ({
      url,
      failures: 0,
      lastUsed: 0,
      cooldownUntil: 0,
      totalRequests: 0,
    }))
  },

  getAvailableProxies(): ProxyState[] {
    const now = Date.now()
    return this.proxies
      .filter((p) => p.failures < 10 && now >= p.cooldownUntil)
      .sort((a, b) => a.lastUsed - b.lastUsed) // LRU ordering
  },

  /**
   * Allocates proxy pools for N workers.
   * Distributes all available proxies evenly across workers.
   * Each worker gets multiple proxies to rotate through.
   * @returns Array of URL-string arrays, one per worker.
   */
  /**
   * Siguiente proxy disponible, por LRU, marcándolo como usado. Es la forma de
   * que el orquestador reparta tareas entre **todas** las IPs (antes el proxy
   * se fijaba por worker y `lastUsed` nunca se actualizaba: siempre elegía el
   * mismo y el resto quedaba ocioso).
   */
  acquire(): ProxyState | undefined {
    const proxy = this.getAvailableProxies()[0]
    if (proxy) proxy.lastUsed = Date.now()
    return proxy
  },

  /**
   * Adquiere una IP **de un shard** concreto (`index` de `count`): cada fuente
   * del backfill recibe su propia porción del pool, así dos fuentes nunca
   * compiten por la misma IP (que era lo que hacía saltar el 429 por IP).
   * Dentro del shard se mantiene LRU y el health del pool.
   */
  acquireShard(index: number, count: number): ProxyState | undefined {
    const size = Math.max(1, Math.floor(this.proxies.length / count))
    const from = index * size
    const to = index === count - 1 ? this.proxies.length : from + size
    const slice = this.proxies.slice(from, to)
    if (slice.length === 0) return this.acquire()

    const now = Date.now()
    const healthy = slice
      .filter((p) => p.failures < 10 && now >= p.cooldownUntil)
      .sort((a, b) => a.lastUsed - b.lastUsed)
    const proxy = healthy[0]
    if (!proxy) return this.acquire()
    proxy.lastUsed = Date.now()
    return proxy
  },

  /**
   * IP para una tarea que va por el pool: `undefined` si no hay pool (sale
   * directo) y `null` si lo hay pero nadie sirve ahora (no debe salir).
   */
  acquireFor(shard?: {
    index: number
    count: number
  }): ProxyState | null | undefined {
    const proxy = shard
      ? this.acquireShard(shard.index, shard.count)
      : this.acquire()
    if (proxy) return proxy
    return rawProxies.length > 0 || this.proxies.length > 0 ? null : undefined
  },

  allocateForWorkers(workerCount: number) {
    const available = this.getAvailableProxies()

    // Degradar, no abortar: si hay menos proxies que workers, arrancan menos
    // (antes lanzaba y tumbaba la corrida entera).
    if (available.length < workerCount) {
      console.warn(
        `📡 Solo ${available.length} proxies disponibles para ${workerCount} workers: se arrancan ${available.length}`
      )
    }

    return available.slice(0, workerCount)
  },

  /**
   * Penaliza un proxy. El llamador debe invocarlo **solo** cuando el fallo es
   * atribuible al proxy (`FetchError.proxyFault`): un 404, un 429 o credenciales
   * inválidas son de la fuente (decisión H-07).
   */
  reportFailure(proxyUrl: string, status?: number) {
    const proxy = this.proxies.find((p) => p.url === proxyUrl)
    if (!proxy) return
    // Un 407 no dice nada de la salud de la IP (credenciales, lista cambiada):
    // queda fuera un rato y vuelve, sin acercarse a darse por muerta.
    if (status === 407) {
      proxy.cooldownUntil = Date.now() + REFUSED_COOLDOWN_MS
      return
    }
    proxy.failures++
    // El cooldown era exponencial (2^n s): con un 8 % de timeouts, las IPs
    // buena quedaban fuera minutos y el pool se encogía (espiral mortal:
    // menos IPs → más tráfico cada una → más 429 → más timeouts). 5 s y el
    // LRU ya rotates las IPs; las que mueren de verdad se descartan por el
    // filtro de salud.
    proxy.cooldownUntil = Math.max(proxy.cooldownUntil, Date.now() + 5_000)
  },

  reportSuccess(proxyUrl: string) {
    const proxy = this.proxies.find((p) => p.url === proxyUrl)
    if (!proxy) return
    proxy.failures = Math.max(0, proxy.failures - 1)
    proxy.cooldownUntil = 0
    proxy.totalRequests++
  },

  getHealthSummary(): {
    total: number
    healthy: number
    cooldown: number
    dead: number
  } {
    const now = Date.now()
    const total = this.proxies.length
    const dead = this.proxies.filter((p) => p.failures >= 10).length
    const cooldown = this.proxies.filter(
      (p) => p.failures < 10 && now < p.cooldownUntil
    ).length
    const healthy = total - dead - cooldown
    return { total, healthy, cooldown, dead }
  },
}
