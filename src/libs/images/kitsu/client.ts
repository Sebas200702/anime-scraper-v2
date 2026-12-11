import { RateGate, gateKey } from '../../../core/rateGate.js'
import type { RateLimits } from '../../../core/rateGate.js'
import { send as defaultSend } from '../../transport.js'
import type { TransportRequest, TransportResponse } from '../../transport.js'
import type { DiskCache } from './cache.js'
import type { PlaceholderProbe } from './placeholder.js'
import type { ProxyPool } from './pool.js'
import type { KitsuStats } from './types.js'

export const KITSU_API = 'https://kitsu.app/api/edge'
export const USER_AGENT = 'anidev-scraper/1.0 (image backfill)'
/** Cuota por IP de la API; la CDN de imágenes no es API: ritmo más suelto. */
const API_LIMITS: RateLimits = { perSecond: 1, perMinute: 60 }
const CDN_LIMITS: RateLimits = { perSecond: 4, perMinute: 240 }
const limitsFor = (url: string) =>
  new URL(url).host === 'kitsu.app' ? API_LIMITS : CDN_LIMITS
const MAX_ATTEMPTS = 6
const BAN_MS = 30_000

type Send = (req: TransportRequest) => Promise<TransportResponse>
type Sleep = (ms: number) => Promise<void>

export interface KitsuClientDeps {
  pool: ProxyPool
  /** Gate `host|proxy` (por defecto uno propio). */
  gate?: RateGate
  cache: DiskCache
  stats: KitsuStats
  send?: Send
  /** Descarga de bytes (por defecto `fetch` con el proxy del slot). */
  download?: (url: string, proxy: string) => Promise<Uint8Array>
  sleep?: Sleep
}

const defaultDownload = async (url: string, proxy: string) => {
  const init: Record<string, unknown> = {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(30_000),
    proxy,
  }
  const response = await fetch(url, init as RequestInit)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return new Uint8Array(await response.arrayBuffer())
}

const realSleep: Sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export const createKitsuClient = (deps: KitsuClientDeps) => {
  const { pool, cache, stats } = deps
  const send = deps.send ?? defaultSend
  const download = deps.download ?? defaultDownload
  const sleep = deps.sleep ?? realSleep
  const gate = deps.gate ?? new RateGate()

  const request = async (
    method: 'GET' | 'HEAD',
    url: string
  ): Promise<TransportResponse | null> => {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const proxy = await pool.checkout()
      try {
        const key = gateKey(url, proxy)
        await gate.acquire(key, limitsFor(url))
        stats.requests++
        const response = await send({
          url,
          method,
          headers: {
            'User-Agent': USER_AGENT,
            Accept: 'application/vnd.api+json',
          },
          proxy,
          headersTimeoutMs: 20_000,
          bodyTimeoutMs: 30_000,
          signal: AbortSignal.timeout(40_000),
        })
        if ([403, 407, 429].includes(response.status)) {
          const ms = BAN_MS * attempt
          gate.pause(key, ms)
          pool.reject(proxy, ms)
          continue
        }
        if (response.status >= 500) {
          pool.fail(proxy)
          continue
        }
        pool.succeed(proxy)
        return response
      } catch {
        pool.fail(proxy)
        await sleep(200 * attempt)
      } finally {
        pool.release(proxy)
      }
    }
    stats.errors++
    return null
  }

  return {
    /** GET JSON con caché; `null` si Kitsu no respondió bien. */
    async getJson(kind: string, path: string): Promise<unknown | null> {
      const cached = await cache.get(kind, path)
      if (cached !== null) {
        stats.cacheHits++
        return JSON.parse(cached)
      }
      const response = await request('GET', `${KITSU_API}${path}`)
      if (!response) return null
      if (response.status === 404) {
        await cache.set(kind, path, '{"data":[]}')
        return { data: [] }
      }
      if (response.status !== 200) {
        stats.errors++
        return null
      }
      await cache.set(kind, path, response.text)
      return JSON.parse(response.text)
    },

    /** Sondas para `checkPoster`: HEAD (cacheado) y descarga de bytes. */
    probe(): PlaceholderProbe {
      return {
        head: async (url) => {
          const cached = await cache.get('head', url)
          if (cached !== null) return Number(cached) || null
          const response = await request('HEAD', url)
          if (!response || response.status !== 200) return null
          const length = Number(response.headers.get('content-length'))
          if (!Number.isFinite(length) || length <= 0) return null
          await cache.set('head', url, String(length))
          return length
        },
        bytes: async (url) => {
          for (let attempt = 1; attempt <= 3; attempt++) {
            const proxy = await pool.checkout()
            try {
              await gate.acquire(gateKey(url, proxy), CDN_LIMITS)
              stats.requests++
              return await download(url, proxy)
            } catch {
              pool.fail(proxy)
            } finally {
              pool.release(proxy)
            }
          }
          return null
        },
      }
    },
  }
}

export type KitsuClient = ReturnType<typeof createKitsuClient>
