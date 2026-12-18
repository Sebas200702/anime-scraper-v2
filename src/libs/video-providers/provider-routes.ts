import { readFileSync } from 'node:fs'
import { parseFallbackProxies } from '../egress/fallback.js'
import { parseProxyEntries } from '../proxyCandidates.js'
import { isSocksProxy, normalizeProxy } from '../transport.js'
import { createProviderFetch, getProviderProxyUrl } from './provider-proxy.js'

/**
 * Per-provider egress route.
 *
 * - `warp`: the shared provider proxy (WARP in production). Fail-closed; the
 *   default for every provider.
 * - `direct`: a plain `fetch` from the server's own IP. Only for providers
 *   explicitly mapped to it (some sites block WARP but accept the VPS IP).
 * - `webshare`: rotating residential proxies from the proxy list, retrying
 *   with a different entry when one is blocked. Fails closed without a list.
 */
export type EgressRoute = 'warp' | 'direct' | 'webshare'

const ROUTES: ReadonlySet<string> = new Set(['warp', 'direct', 'webshare'])

/** Providers that leave the default (`warp`) route. */
export const DEFAULT_PROVIDER_ROUTES: Readonly<Record<string, EgressRoute>> = {
  jkanime: 'webshare',
  animegratis: 'webshare',
  'animegratis-es': 'webshare',
  latanime: 'direct',
  'latanime-es': 'direct',
}

type Env = Record<string, string | undefined>

/**
 * Defaults merged with `PROVIDER_EGRESS_ROUTES` (`id=route` pairs separated by
 * commas or spaces). Malformed pairs and unknown routes are ignored with a
 * warning.
 */
export const resolveProviderRoutes = (
  env: Env = process.env
): Readonly<Record<string, EgressRoute>> => {
  const routes: Record<string, EgressRoute> = Object.assign(
    Object.create(null) as Record<string, EgressRoute>,
    DEFAULT_PROVIDER_ROUTES
  )
  for (const pair of (env.PROVIDER_EGRESS_ROUTES ?? '').split(/[\s,]+/)) {
    if (!pair) continue
    const [id, route, ...rest] = pair.split('=')
    const name = id?.trim()
    const value = route?.trim().toLowerCase()
    if (!name || !value || rest.length > 0 || !ROUTES.has(value)) {
      console.warn(
        `[egress] ignoring PROVIDER_EGRESS_ROUTES entry "${pair}": expected id=warp|direct|webshare`
      )
      continue
    }
    routes[name] = value as EgressRoute
  }
  return routes
}

/** Route of one provider; anything not mapped is `warp`. */
export const getProviderRoute = (
  id: string,
  env: Env = process.env
): EgressRoute => {
  const routes = resolveProviderRoutes(env)
  return Object.hasOwn(routes, id) ? (routes[id] as EgressRoute) : 'warp'
}

const BLOCK_STATUSES: ReadonlySet<number> = new Set([403, 407, 429])
const BLOCK_MARKERS = [
  'just a moment',
  'cf-chl',
  'vpn no permitida',
  'vpn o warp detectada',
]
const DEFAULT_ATTEMPTS = 3
const DEFAULT_ATTEMPT_TIMEOUT_MS = 4_000
const DEFAULT_COOLDOWN_MS = 60_000
const DEFAULT_TIMEOUT_COOLDOWN_MS = 5_000
const SCAN_LIMIT_BYTES = 64 * 1024

const warned = new Set<string>()
const warnOnce = (key: string, message: string): void => {
  if (warned.has(key)) return
  warned.add(key)
  console.warn(message)
}

/** Proxy list for the `webshare` route: env first, then `proxies.json`. */
export const loadWebshareProxies = (
  env: Env = process.env,
  readFile: (path: string) => string = (path) => readFileSync(path, 'utf8')
): string[] => {
  const credentials = { user: env.PROXY_USER, pass: env.PROXY_PASS }
  const fromEnv = parseFallbackProxies(env.EGRESS_FALLBACK_PROXIES, credentials)
  if (fromEnv.length > 0) return fromEnv
  try {
    const entries = parseProxyEntries(readFile('./proxies.json'))
    const proxies = entries
      .map((entry) => normalizeProxy(entry, credentials))
      .filter(
        (proxy): proxy is string =>
          proxy !== null && /^https?:/.test(proxy) && !isSocksProxy(proxy)
      )
    return [...new Set(proxies)]
  } catch {
    return []
  }
}

const isAbort = (error: unknown): boolean =>
  error instanceof Error &&
  (error.name === 'AbortError' || error.name === 'TimeoutError')

const isBlocked = async (response: Response): Promise<boolean> => {
  if (BLOCK_STATUSES.has(response.status)) return true
  const type = response.headers.get('content-type') ?? ''
  if (!/text\/(html|plain)/i.test(type)) return false
  try {
    const body = response.clone().body
    if (!body) return false
    const reader = body.getReader()
    const decoder = new TextDecoder()
    let text = ''
    let read = 0
    while (read < SCAN_LIMIT_BYTES) {
      const { done, value } = await reader.read()
      if (done) break
      read += value.byteLength
      text += decoder.decode(value, { stream: true })
    }
    await reader.cancel().catch(() => {})
    text = text.slice(0, SCAN_LIMIT_BYTES).toLowerCase()
    return BLOCK_MARKERS.some((marker) => text.includes(marker))
  } catch {
    return false
  }
}

/** Only idempotent, body-less requests are safe to replay on another proxy. */
const isReplayable = (
  input: Parameters<typeof fetch>[0],
  init: RequestInit | undefined
): boolean => {
  const request = input instanceof Request ? input : undefined
  const method = (init?.method ?? request?.method ?? 'GET').toUpperCase()
  const body = init?.body ?? request?.body
  return (method === 'GET' || method === 'HEAD') && body == null
}

export interface WebshareFetchOptions {
  readonly proxies: () => readonly string[]
  readonly attempts?: number
  readonly fetchImpl?: typeof fetch
  readonly label?: string
  /** Per-attempt budget until response headers; well under provider deadlines. */
  readonly attemptTimeoutMs?: number
  /** How long an entry that blocked or failed on the network is skipped. */
  readonly cooldownMs?: number
  /** Shorter skip for an entry that only exceeded the attempt timeout. */
  readonly timeoutCooldownMs?: number
  /** Test seams. */
  readonly now?: () => number
  readonly random?: () => number
}

/**
 * `fetch` through the proxy list. A blocked response (403/407/429 or a
 * challenge page), a network error or an attempt that exceeds
 * `attemptTimeoutMs` moves on to the next entry, up to `attempts` distinct
 * entries, and puts the failing entry on a cooldown so later requests skip it
 * (cooling entries are still used when nothing else is left). The last blocked
 * response is returned if all fail. Requests start at a random entry and then
 * advance round-robin. The caller's own abort is never retried. With no list
 * it throws instead of going out directly. Only GET/HEAD requests without a
 * body are retried; anything else gets a single attempt.
 */
export const createWebshareFetch = ({
  proxies,
  attempts = DEFAULT_ATTEMPTS,
  fetchImpl,
  label = 'webshare',
  attemptTimeoutMs = DEFAULT_ATTEMPT_TIMEOUT_MS,
  cooldownMs = DEFAULT_COOLDOWN_MS,
  timeoutCooldownMs = DEFAULT_TIMEOUT_COOLDOWN_MS,
  now = Date.now,
  random = Math.random,
}: WebshareFetchOptions): typeof fetch => {
  let cursor: number | undefined
  const coolingUntil = new Map<string, number>()
  const cool = (proxy: string, ms: number): void => {
    coolingUntil.set(proxy, now() + ms)
  }
  /** Up to `count` distinct indexes from `start`: ready entries first. */
  const choose = (
    list: readonly string[],
    start: number,
    count: number
  ): number[] => {
    const ready: number[] = []
    const cooling: number[] = []
    const current = now()
    for (let offset = 0; offset < list.length; offset++) {
      const index = (start + offset) % list.length
      const until = coolingUntil.get(list[index] as string)
      if (until !== undefined && until > current) cooling.push(index)
      else ready.push(index)
    }
    return [...ready, ...cooling].slice(0, count)
  }

  return (async (input, init) => {
    const list = proxies()
    if (list.length === 0) {
      warnOnce(
        `${label}:empty`,
        `[egress] ${label}: no proxy list (EGRESS_FALLBACK_PROXIES or proxies.json); provider requests are refused, never sent directly`
      )
      throw new Error(
        `${label}: no proxy list available; refusing to go direct`
      )
    }
    const send = fetchImpl ?? globalThis.fetch
    const tries = isReplayable(input, init)
      ? Math.min(attempts, list.length)
      : 1
    const start = (cursor ?? Math.floor(random() * list.length)) % list.length
    const callerSignal = init?.signal ?? undefined
    let lastResponse: Response | undefined
    let lastError: unknown
    let lastIndex = start
    for (const index of choose(list, start, tries)) {
      lastIndex = index
      const proxy = list[index] as string
      const attempt = new AbortController()
      let timedOut = false
      // `any` holds no strong listener on the caller's (possibly long-lived)
      // signal; the attempt timer is cleared once headers arrive, so only the
      // caller can abort a body that is still streaming.
      const signal = callerSignal
        ? AbortSignal.any([callerSignal, attempt.signal])
        : attempt.signal
      const timer = setTimeout(() => {
        timedOut = true
        attempt.abort(
          new DOMException(
            `${label}: attempt exceeded ${attemptTimeoutMs}ms`,
            'TimeoutError'
          )
        )
      }, attemptTimeoutMs)
      try {
        const response = await send(input, {
          ...init,
          signal,
          proxy,
        } as unknown as RequestInit)
        const blocked = await isBlocked(response)
        if (timedOut) {
          await response.body?.cancel().catch(() => {})
          throw attempt.signal.reason
        }
        clearTimeout(timer)
        if (!blocked) {
          cursor = (index + 1) % list.length
          await lastResponse?.body?.cancel().catch(() => {})
          return response
        }
        cool(proxy, cooldownMs)
        await lastResponse?.body?.cancel().catch(() => {})
        lastResponse = response
        lastError = undefined
      } catch (error) {
        clearTimeout(timer)
        if (callerSignal?.aborted || (!timedOut && isAbort(error))) {
          await lastResponse?.body?.cancel().catch(() => {})
          throw error
        }
        cool(proxy, timedOut ? timeoutCooldownMs : cooldownMs)
        lastError = error
      }
    }
    cursor = (lastIndex + 1) % list.length
    if (lastResponse) return lastResponse
    throw lastError
  }) as typeof fetch
}

let sharedWebshare: typeof fetch | undefined
let cachedProxies: string[] | undefined

/** The route's fetch for one provider id. */
export const createRoutedFetch = (
  providerId: string,
  env: Env = process.env
): typeof fetch => {
  const route = getProviderRoute(providerId, env)
  if (route === 'direct') {
    return ((input, init) => globalThis.fetch(input, init)) as typeof fetch
  }
  if (route === 'webshare') {
    sharedWebshare ??= createWebshareFetch({
      proxies: () => {
        cachedProxies ??= loadWebshareProxies(env)
        return cachedProxies
      },
    })
    return sharedWebshare
  }
  return createProviderFetch(getProviderProxyUrl(env))
}

/** Test hook: forget cached proxy list and shared fetch. */
export const resetProviderRoutesForTests = (): void => {
  sharedWebshare = undefined
  cachedProxies = undefined
  warned.clear()
}
