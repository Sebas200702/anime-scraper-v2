import { createRateLimiter } from '../../utils/rateLimit.js'
import { FetchError, fetcher } from '../fetcher.js'
import type { ProxyTarget } from '../transport.js'
import type { GetJson } from './types.js'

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

/** Generic client name: metadata APIs ask for an identifying UA, not a browser. */
const USER_AGENT = 'anidev-metadata/1.0'

/** JSON transport over the shared fetcher, rate limited per host. */
export const createGetJson =
  (proxy?: ProxyTarget): GetJson =>
  async (url, init) => {
    const host = new URL(url).host
    const limiter = limiterFor(host, proxy)
    if (limiter) await limiter()
    return request(url, init, proxy, host === MANGABAKA_HOST)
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
      'User-Agent': USER_AGENT,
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
