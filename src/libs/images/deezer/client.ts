import { sleep } from '../music/http.js'
import type { ProxyPool } from '../music/pool.js'
import {
  TransientProviderError,
  isTransientStatus,
} from '../music/transient.js'
import {
  type DeezerCandidate,
  type SearchMode,
  deezerSearchUrl,
  isQuotaError,
  parseDeezer,
  parseOembed,
  spotifyOembedUrl,
} from './providers.js'

export { TransientProviderError }

export interface DeezerClientOptions {
  deezer: Pick<ProxyPool, 'request'>
  spotify: Pick<ProxyPool, 'request'>
  wait?: (ms: number) => Promise<void>
  /** Tries per request on Deezer quota answers (default 4). */
  maxAttempts?: number
}

export const createDeezerClient = ({
  deezer,
  spotify,
  wait = sleep,
  maxAttempts = 4,
}: DeezerClientOptions) => {
  const stats = { requests: 0, quotaHits: 0 }

  const failStatus = (host: string, status: number): never => {
    // 403/407/429 after the pool's retries: Deezer blocks ~1 in 5 datacenter
    // proxies, so this fails only the track; the failure streak catches a
    // real ban.
    if (isTransientStatus(status) || [403, 407, 429].includes(status))
      throw new TransientProviderError(`HTTP ${status} for ${host}`)
    throw new Error(`HTTP ${status} for ${host}`)
  }

  return {
    stats,
    async search(
      title: string,
      artist?: string,
      mode: SearchMode = 'fielded'
    ): Promise<DeezerCandidate[]> {
      const url = deezerSearchUrl(title, artist, mode)
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        stats.requests++
        const res = await deezer.request(url, {
          headers: { accept: 'application/json' },
        })
        if (res.status !== 200) failStatus('api.deezer.com', res.status)
        const json = JSON.parse(res.text)
        if (isQuotaError(json)) {
          // The pool paces per IP; a quota body means this IP was hot.
          stats.quotaHits++
          await wait(500 * attempt)
          continue
        }
        return parseDeezer(json)
      }
      throw new TransientProviderError('Deezer quota exceeded on every try')
    },
    /** Cover thumbnail of a Spotify track page; undefined when it has none. */
    async oembed(trackUrl: string): Promise<string | undefined> {
      stats.requests++
      const res = await spotify.request(spotifyOembedUrl(trackUrl), {
        headers: { accept: 'application/json' },
      })
      if (res.status === 404) return undefined
      if (res.status !== 200) failStatus('open.spotify.com', res.status)
      return parseOembed(JSON.parse(res.text))
    },
  }
}

export type DeezerClient = ReturnType<typeof createDeezerClient>
