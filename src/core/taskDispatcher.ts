/**
 * Orquestador de ingesta: reparte las tareas entre las IPs disponibles,
 * respeta la cuota por (host, IP) y alimenta el pool con el resultado.
 *
 * Vive en el proceso padre (decisión D-S1): es el único que conoce la cuota
 * global, qué proxy se usó en cada request y qué causa tuvo cada fallo. El
 * trabajo real (`run`) se inyecta, así que es testeable sin red.
 */
import type { ProxyState } from 'types/index.js'
import { FetchError } from '../libs/httpError.js'
import { SkippedTaskError } from '../libs/skippedTaskError.js'
import {
  type BatchOutcome,
  type BatchResults,
  resolveBatchEntry,
  takeGroup,
} from './batchDispatch.js'
import { type RateLimits, RateGate, proxyKey } from './rateGate.js'

export interface DispatcherTask {
  id: number
  taskType: string
}

export interface DispatchHooks<T> {
  /** Ejecuta la tarea (fetch + mapeo) usando la IP indicada. */
  run: (task: DispatcherTask, proxyUrl: string | undefined) => Promise<T>
  /**
   * Fetch de un grupo (T11): un request para N tareas del mismo tipo, con el
   * resultado por id de tarea. Solo se usa con `fetchBatchSize`.
   */
  runBatch?: (
    tasks: DispatcherTask[],
    proxyUrl: string | undefined
  ) => Promise<BatchResults<T>>
  onDone: (
    task: DispatcherTask,
    data: T,
    proxyUrl?: string
  ) => Promise<void> | void
  onError: (
    task: DispatcherTask,
    error: unknown,
    proxyUrl?: string
  ) => Promise<void> | void
}

export interface DispatchSummary {
  processed: number
  failed: number
  /** Fallos por causa (`FetchError.kind`), para el registro de la corrida. */
  byKind: Record<string, number>
  /** IPs de salida realmente usadas en la corrida. */
  proxiesUsed: number
  /**
   * Tareas claimadas que no llegaron a ejecutarse porque se alcanzó el
   * deadline. Quien llama las devuelve a `pending` (no se pierden con un lease).
   */
  unprocessedIds: number[]
  /** El circuit breaker (o la falta de proxy) cortó la fuente. */
  aborted: boolean
  /** Se cortó porque el pool no tenía ningún proxy usable. */
  noProxy?: boolean
}

export interface TaskDispatcherOptions {
  /** Cuántas tareas pueden estar en vuelo a la vez. */
  maxInFlight: number
  gate: RateGate
  /** `undefined`: sale directo. `null`: hay pool sin proxy usable, no sale. */
  acquireProxy: () => ProxyState | null | undefined
  /** Host y cuota de la tarea (la clave del gate añade la IP de salida). */
  limitsFor: (task: DispatcherTask) => { host: string; limits: RateLimits }
  /**
   * Se invoca al terminar cada tarea: sin error = éxito (limpia el proxy),
   * con error = fallo atribuible al proxy (`FetchError.proxyFault`).
   */
  reportProxy?: (proxyUrl: string | undefined, error?: FetchError) => void
  /**
   * Tope global de conexiones compartido entre fuentes (trial: 10). Se toma
   * justo antes del fetch y se suelta al terminar; el guardado no lo ocupa.
   */
  budget?: { acquire: () => Promise<void>; release: () => void }
  /**
   * Clave del gate. Por defecto `host|proxy` (cuota por IP). Fuentes con cuota
   * por API key (TVDB) pasan una clave que ignora el proxy: paralelizar entre
   * IPs no multiplica la cuota y sí la rompería.
   */
  gateKeyFor?: (host: string, proxyUrl?: string) => string
  /**
   * Epoch ms de corte: al alcanzarlo no se desencolan más tareas (las que están
   * en vuelo terminan). Evita que una fuente caída (timeouts) bloquee el
   * presupuesto entero de la corrida.
   */
  deadline?: number
  /**
   * Circuit breaker: si se acumulan N fallos **transitorios** seguidos (timeout,
   * red, bloqueo, rate limit), se corta la fuente en esta corrida. Una API caída
   * no debe quemar el presupuesto ni los intentos de decenas de tareas.
   */
  maxConsecutiveFailures?: number
  /**
   * Tareas del mismo tipo por request (T11). Sin valor (o sin `runBatch`), una
   * tarea por request como siempre. Con valor, el gate se paga una vez por
   * grupo y cada tarea sigue con su propio onDone/onError.
   */
  fetchBatchSize?: number
  /** Clave de grupo (por defecto `taskType`): solo se agrupan iguales. */
  batchKeyFor?: (task: DispatcherTask) => string
  onProgress?: (summary: DispatchSummary) => void
}

/** Otras IPs que prueba una tarea cuando su proxy responde 407. */
const MAX_PROXY_SWAPS = 3

/** 407: el proxy rechaza las credenciales; la fuente ni vio la petición. */
const isProxyRefusal = (error: unknown): error is FetchError =>
  error instanceof FetchError && error.status === 407

/** Cómo acabó el request y por qué IP salió al final. */
type Attempt<R> = { proxyUrl: string | undefined; key: string } & (
  | { ok: true; value: R }
  | { ok: false; error: unknown }
)

export class TaskDispatcher {
  private consecutiveFailures = 0
  private aborted = false

  constructor(private readonly options: TaskDispatcherOptions) {}

  async drain<T>(
    tasks: DispatcherTask[],
    hooks: DispatchHooks<T>
  ): Promise<DispatchSummary> {
    const queue = [...tasks]
    this.consecutiveFailures = 0
    this.aborted = false
    const summary: DispatchSummary = {
      processed: 0,
      failed: 0,
      byKind: {},
      proxiesUsed: 0,
      unprocessedIds: [],
      aborted: false,
    }
    const usedProxies = new Set<string>()
    const batchSize = hooks.runBatch ? (this.options.fetchBatchSize ?? 0) : 0

    const runners = Array.from(
      { length: Math.max(1, Math.min(this.options.maxInFlight, queue.length)) },
      async () => {
        for (;;) {
          if (this.aborted) return
          if (this.options.deadline && Date.now() >= this.options.deadline) {
            return
          }
          if (batchSize > 0) {
            const group = takeGroup(queue, batchSize, this.options.batchKeyFor)
            if (group.length === 0) return
            await this.dispatchGroup(group, hooks, summary, usedProxies)
            continue
          }
          const task = queue.shift()
          if (!task) return
          await this.dispatchOne(task, hooks, summary, usedProxies)
        }
      }
    )

    await Promise.all(runners)
    summary.proxiesUsed = usedProxies.size
    summary.unprocessedIds.push(...queue.map((task) => task.id))
    summary.aborted = this.aborted
    return summary
  }

  /** IP de salida, cuota y clave del gate de una tarea. */
  private route(task: DispatcherTask, usedProxies: Set<string>) {
    const proxy = this.options.acquireProxy()
    if (proxy === null) return null
    const proxyUrl = proxy?.url
    if (proxyUrl) usedProxies.add(proxyUrl)

    const { host, limits } = this.options.limitsFor(task)
    const key = this.options.gateKeyFor
      ? this.options.gateKeyFor(host, proxyUrl)
      : proxyKey(host, proxyUrl)
    return { proxyUrl, key, limits }
  }

  /** Conexión del presupuesto global solo durante el fetch del grupo. */
  private async fetching<R>(fetch: () => Promise<R>): Promise<R> {
    const budget = this.options.budget
    if (budget) await budget.acquire()
    try {
      return await fetch()
    } finally {
      budget?.release()
    }
  }

  /**
   * Request con su cuota. Un 407 aparta el proxy y repite por otro (cada IP
   * paga su cupo). `null`: no queda proxy y no se sale directo.
   */
  private async request<R>(
    task: DispatcherTask,
    usedProxies: Set<string>,
    call: (proxyUrl: string | undefined) => Promise<R>
  ): Promise<Attempt<R> | null> {
    let route = this.route(task, usedProxies)
    if (!route) return null
    const refused = new Set<string>()
    for (;;) {
      // Cuota por (host, IP): con una IP por tarea, cada una va a su cuota.
      await this.options.gate.acquire(route.key, route.limits)
      try {
        const { proxyUrl } = route
        const value = await this.fetching(() => call(proxyUrl))
        return { ...route, ok: true, value }
      } catch (error) {
        const failed = { ...route, ok: false as const, error }
        if (!isProxyRefusal(error) || !route.proxyUrl) return failed
        if (refused.size >= MAX_PROXY_SWAPS) return failed
        refused.add(route.proxyUrl)
        this.options.reportProxy?.(route.proxyUrl, error)
        route = this.route(task, usedProxies)
        if (!route) return null
        if (!route.proxyUrl || refused.has(route.proxyUrl)) return failed
      }
    }
  }

  private async dispatchOne<T>(
    task: DispatcherTask,
    hooks: DispatchHooks<T>,
    summary: DispatchSummary,
    usedProxies: Set<string>
  ): Promise<void> {
    // La conexión se toma para el fetch y se suelta al volver: el mapeo y el
    // guardado no consumen cupo del proveedor.
    const attempt = await this.request(task, usedProxies, (proxyUrl) =>
      hooks.run(task, proxyUrl)
    )
    if (!attempt) return this.holdBack([task], summary)
    const { proxyUrl, key } = attempt

    try {
      if (!attempt.ok) throw attempt.error
      this.options.reportProxy?.(proxyUrl)
      await hooks.onDone(task, attempt.value, proxyUrl)
      summary.processed++
      this.consecutiveFailures = 0
    } catch (error) {
      const kind = this.requestFailed(error, proxyUrl, key)
      summary.byKind[kind] = (summary.byKind[kind] ?? 0) + 1
      summary.failed++
      await hooks.onError(task, error, proxyUrl)
    }

    this.options.onProgress?.(summary)
  }

  /**
   * Un request para todo el grupo (T11): gate, proxy y circuit breaker cuentan
   * **el request**; el resultado (done/error) sigue siendo por tarea.
   */
  private async dispatchGroup<T>(
    group: DispatcherTask[],
    hooks: DispatchHooks<T>,
    summary: DispatchSummary,
    usedProxies: Set<string>
  ): Promise<void> {
    // Un cupo del gate para todo el grupo: es un solo request.
    const attempt = await this.request(group[0]!, usedProxies, (url) =>
      hooks.runBatch!(group, url)
    )
    if (!attempt) return this.holdBack(group, summary)
    const { proxyUrl, key } = attempt
    const outcome: BatchOutcome<T> = {}
    if (attempt.ok) {
      outcome.results = attempt.value
      this.options.reportProxy?.(proxyUrl)
      this.consecutiveFailures = 0
    } else {
      outcome.failure = { error: attempt.error }
      this.requestFailed(attempt.error, proxyUrl, key)
    }

    for (const task of group) {
      try {
        const data = resolveBatchEntry(task, outcome)
        await hooks.onDone(task, data, proxyUrl)
        summary.processed++
      } catch (error) {
        const kind = kindOf(error)
        summary.byKind[kind] = (summary.byKind[kind] ?? 0) + 1
        summary.failed++
        await hooks.onError(task, error, proxyUrl)
      }
      this.options.onProgress?.(summary)
    }
  }

  /** Sin proxy: las tareas quedan sin ejecutar y la fuente se corta. */
  private holdBack(tasks: DispatcherTask[], summary: DispatchSummary) {
    summary.unprocessedIds.push(...tasks.map((task) => task.id))
    summary.noProxy = true
    this.aborted = true
  }

  /** Efectos de un request fallido sobre el proxy, el gate y el breaker. */
  private requestFailed(
    error: unknown,
    proxyUrl: string | undefined,
    key: string
  ): string {
    const fetchError = error instanceof FetchError ? error : undefined

    // Solo se penaliza al proxy si el fallo es atribuible a la IP (H-07):
    // un 404, un 429 o credenciales inválidas son de la fuente.
    if (fetchError?.proxyFault) {
      this.options.reportProxy?.(proxyUrl, fetchError)
    }

    // `Retry-After`: se pausa esa (host, IP) concreta, no todas.
    if (fetchError?.kind === 'rate_limit' && fetchError.retryAfterMs) {
      this.options.gate.pause(key, fetchError.retryAfterMs)
    }

    const kind = kindOf(error)
    // `not_found` y `skipped` son datos, no una caída: no cortan la fuente.
    if (kind !== 'not_found' && kind !== 'skipped') {
      this.consecutiveFailures++
      const limit = this.options.maxConsecutiveFailures
      if (limit && this.consecutiveFailures >= limit) {
        this.aborted = true
        console.warn(
          `⚡ Circuit breaker: ${this.consecutiveFailures} fallos transitorios seguidos; se corta la fuente en esta corrida`
        )
      }
    } else {
      this.consecutiveFailures = 0
    }
    return kind
  }
}

const kindOf = (error: unknown): string =>
  error instanceof SkippedTaskError
    ? 'skipped'
    : isProxyRefusal(error)
      ? 'proxy_auth'
      : error instanceof FetchError
        ? error.kind
        : 'unknown'
