import { sleep } from './http.js'
import {
  ANIZIP_BASE_URL,
  type AnizipCacheEntry,
  type AnizipPayload,
  trimPayload,
} from './parse.js'
import type { ProxyPool } from './pool.js'
import type { JsonStore } from './state.js'
import { TransientProviderError, isTransientStatus } from './transient.js'

export class AnizipBanError extends Error {
  constructor(detail: string) {
    super(`ani.zip is throttling or refusing us (${detail}); stopping`)
    this.name = 'AnizipBanError'
  }
}

export interface AnizipClientOptions {
  /** Proxy pool: every request goes through a proxy (never direct). */
  pool: Pick<ProxyPool, 'request'>
  store: JsonStore
  maxAttempts?: number
  wait?: (ms: number) => Promise<void>
}

export const createAnizipClient = ({
  pool,
  store,
  maxAttempts = 4,
  wait = sleep,
}: AnizipClientOptions) => {
  const stats = { network: 0, cached: 0, notFound: 0 }

  const get = async (malId: number): Promise<AnizipCacheEntry> => {
    const key = `mal-${malId}`
    const hit = await store.get<AnizipCacheEntry>(key)
    if (hit) {
      stats.cached++
      return hit
    }
    for (let attempt = 1; ; attempt++) {
      stats.network++
      const res = await pool.request(
        `${ANIZIP_BASE_URL}/mappings?mal_id=${malId}`,
        {
          headers: { accept: 'application/json' },
        }
      )
      if (res.status === 404) {
        stats.notFound++
        const entry: AnizipCacheEntry = { status: 'notfound', mal_id: malId }
        await store.set(key, entry)
        return entry
      }
      if (res.status === 200) {
        const entry = trimPayload(malId, JSON.parse(res.text) as AnizipPayload)
        await store.set(key, entry)
        return entry
      }
      if (res.status === 403) throw new AnizipBanError('HTTP 403')
      if (attempt >= maxAttempts) {
        if (res.status === 429) throw new AnizipBanError('HTTP 429')
        const message = `ani.zip failed for ${malId}: HTTP ${res.status}`
        throw isTransientStatus(res.status)
          ? new TransientProviderError(message)
          : new Error(message)
      }
      const retryAfter = Number(res.headers.get('retry-after'))
      await wait(
        Number.isFinite(retryAfter) && retryAfter > 0
          ? retryAfter * 1_000
          : 1_000 * 2 ** attempt
      )
    }
  }

  return { get, stats }
}

export type AnizipClient = ReturnType<typeof createAnizipClient>
