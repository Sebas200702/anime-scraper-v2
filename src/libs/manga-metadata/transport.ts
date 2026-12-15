import { createRateLimiter } from '../../utils/rateLimit.js'
import { FetchError, fetcher } from '../fetcher.js'
import type { ProxyTarget } from '../transport.js'
import type { GetJson } from './types.js'
import { userAgentFor } from './user-agent.js'

const envInt = (name: string, fallback: number) => {
  const value = Number(process.env[name])
  return Number.isInteger(value) && value > 0 ? value : fallback
}

/**
 * Per-IP budget of each metadata host. The source's RateGate only knows one
 * host (MangaUpdates); these keep MangaDex (5 req/s documented ceiling) and
 * MangaBaka polite as well. Budgets are per (host, egress IP) like the
 * RateGate, so a proxied backfill fans out instead of sharing one budget.
 */
const BUDGETS: Record<string, () => [perSecond: number, perMinute: number]> = {
  'api.mangadex.org': () => [
    envInt('MANGA_METADATA_MANGADEX_PER_SECOND', 3),
    envInt('MANGA_METADATA_MANGADEX_PER_MINUTE', 150),
  ],
  'api.mangaupdates.com': () => [
    envInt('MANGA_METADATA_MANGAUPDATES_PER_SECOND', 1),
    envInt('MANGA_METADATA_MANGAUPDATES_PER_MINUTE', 20),
  ],
  'api.mangabaka.org': () => [
    envInt('MANGA_METADATA_MANGABAKA_PER_SECOND', 2),
    envInt('MANGA_METADATA_MANGABAKA_PER_MINUTE', 60),
  ],
}

const limiters = new Map<string, () => Promise<void>>()

const limiterFor = (host: string, proxy?: ProxyTarget) => {
  const budget = BUDGETS[host]
  if (!budget) return undefined
  const key = `${host}|${typeof proxy === 'string' ? proxy : proxy ? 'agent' : 'direct'}`
  let limiter = limiters.get(key)
  if (!limiter) {
    limiter = createRateLimiter(...budget())
    limiters.set(key, limiter)
  }
  return limiter
}

/** MangaBaka is only a crosswalk fallback: one attempt, never a retry storm. */
const MANGABAKA_HOST = 'api.mangabaka.org'

/**
 * MangaUpdates answers 429 with `retry_after` (seconds) in the JSON body, not
 * a header. The whole (host, proxy) pair cools down for that long, so every
 * task on that proxy waits instead of hammering it, then the request retries.
 */
const MANGAUPDATES_HOST = 'api.mangaupdates.com'
const MANGAUPDATES_ATTEMPTS = 5
const DEFAULT_COOLDOWN_MS = 60_000
const cooldowns = new Map<string, number>()

export const retryAfterMsOf = (error: FetchError): number => {
  if (error.retryAfterMs !== undefined) return error.retryAfterMs
  const seconds = Number(
    /retry_after\\?"?\s*:\s*(\d+)/.exec(error.message)?.[1]
  )
  return Number.isFinite(seconds) && seconds > 0
    ? seconds * 1000
    : DEFAULT_COOLDOWN_MS
}

const waitCooldown = async (key: string) => {
  const until = cooldowns.get(key) ?? 0
  const wait = until - Date.now()
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
}

/** JSON transport over the shared fetcher, rate limited per host. */
/**
 * A proxy that one API answers 403 for is vetted for that host only (the same
 * request succeeds from other IPs). The request swaps to another proxy at
 * once, and later tasks skip the vetted pair.
 */
const BLOCK_SWAPS = 3
const blocked = new Set<string>()
const pairOf = (host: string, proxy: ProxyTarget | undefined) =>
  `${host}|${typeof proxy === 'string' ? proxy : 'direct'}`

/** Proxy pool used for swaps; the runner registers its own (tests: none). */
let proxyPool: () => readonly string[] = () => []
export const useMetadataProxyPool = (pool: () => readonly string[]) => {
  proxyPool = pool
}

const replacementFor = (host: string): string | undefined => {
  const usable = proxyPool().filter((url) => !blocked.has(pairOf(host, url)))
  return usable[Math.floor(Math.random() * Math.min(usable.length, 50))]
}

const isBlocked = (error: unknown) =>
  error instanceof FetchError && error.kind === 'blocked'
/** Proxy-side faults: another proxy, not a later retry on this one, fixes them. */
const isProxyFault = (error: unknown) =>
  error instanceof FetchError &&
  (error.kind === 'blocked' ||
    error.kind === 'timeout' ||
    error.kind === 'network')

/** One request on one proxy: per-host limits, MangaUpdates cooldowns. */
const requestVia = async (
  url: string,
  init: Parameters<GetJson>[1],
  host: string,
  proxy: ProxyTarget | undefined
): Promise<unknown> => {
  if (host !== MANGAUPDATES_HOST) {
    const limiter = limiterFor(host, proxy)
    if (limiter) await limiter()
    return request(url, init, proxy, true)
  }
  const key = pairOf(host, proxy)
  for (let attempt = 1; ; attempt++) {
    await waitCooldown(key)
    const limiter = limiterFor(host, proxy)
    if (limiter) await limiter()
    try {
      return await request(url, init, proxy, true)
    } catch (error) {
      const limited = error instanceof FetchError && error.kind === 'rate_limit'
      if (!limited || attempt >= MANGAUPDATES_ATTEMPTS) throw error
      const until = Date.now() + retryAfterMsOf(error)
      cooldowns.set(key, Math.max(cooldowns.get(key) ?? 0, until))
    }
  }
}

/** JSON transport over the shared fetcher, rate limited per (host, proxy). */
export const createGetJson =
  (proxy?: ProxyTarget): GetJson =>
  async (url, init) => {
    const host = new URL(url).host
    let current = proxy
    for (let swap = 0; ; swap++) {
      if (typeof current === 'string' && blocked.has(pairOf(host, current)))
        current = replacementFor(host) ?? current
      try {
        return await requestVia(url, init, host, current)
      } catch (error) {
        if (!isProxyFault(error) || typeof current !== 'string') throw error
        if (host === MANGABAKA_HOST || swap >= BLOCK_SWAPS) throw error
        if (isBlocked(error)) blocked.add(pairOf(host, current))
        else current = replacementFor(host) ?? current
      }
    }
  }

const request = (
  url: string,
  init: Parameters<GetJson>[1],
  proxy: ProxyTarget | undefined,
  once: boolean
) =>
  fetcher<unknown>({
    url,
    method: init?.method ?? 'GET',
    headers: {
      'User-Agent': userAgentFor(
        new URL(url).host,
        typeof proxy === 'string' ? proxy : 'direct'
      ),
      Accept: 'application/json',
      ...(init?.body !== undefined
        ? { 'Content-Type': 'application/json' }
        : {}),
    },
    ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    ...(proxy ? { agent: proxy } : {}),
    ...(once ? { retry: { maxAttempts: 1 } } : {}),
    timeoutMs: 15_000,
  })

/** A 404 means "this source does not know the work", not a failure. */
export const notFoundAsUndefined = async <T>(
  run: () => Promise<T>
): Promise<T | undefined> => {
  try {
    return await run()
  } catch (error) {
    if (error instanceof FetchError && error.kind === 'not_found')
      return undefined
    throw error
  }
}
