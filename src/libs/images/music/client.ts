import { createHash } from 'node:crypto'
import { sleep } from './http.js'
import type { ProxyPool } from './pool.js'
import {
  type ItunesCandidate,
  type MusicBrainzCandidate,
  caaIndexUrl,
  itunesUrl,
  musicBrainzUrl,
  parseCaaFront,
  parseItunes,
  parseMusicBrainz,
} from './providers.js'
import type { JsonStore } from './state.js'

export class MusicBanError extends Error {
  constructor(host: string, status: number) {
    super(`${host} answered HTTP ${status} on every proxy tried; stopping`)
    this.name = 'MusicBanError'
  }
}

/** 5xx from a provider: the track is left for a later run, the run goes on. */
export class TransientProviderError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TransientProviderError'
  }
}

/** Minimal counting semaphore. */
const createLimiter = (max: number) => {
  let active = 0
  const waiting: (() => void)[] = []
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active >= max) await new Promise<void>((r) => waiting.push(r))
    active++
    try {
      return await task()
    } finally {
      active--
      waiting.shift()?.()
    }
  }
}

export interface MusicClientOptions {
  /** Global cap of MusicBrainz/CAA calls in flight (they throttle per UA). */
  brainzConcurrency?: number
  wait?: (ms: number) => Promise<void>
  /** Tries per request on provider 5xx (default 3). */
  maxAttempts?: number
  itunes: Pick<ProxyPool, 'request'>
  musicbrainz: Pick<ProxyPool, 'request'>
  caa: Pick<ProxyPool, 'request'>
  store: JsonStore
}

export const createMusicClient = ({
  itunes,
  musicbrainz,
  caa,
  store,
  brainzConcurrency = 3,
  wait = sleep,
  maxAttempts = 3,
}: MusicClientOptions) => {
  const stats = { network: 0, cached: 0 }
  const brainzLimit = createLimiter(brainzConcurrency)

  const requestOnce = (pool: Pick<ProxyPool, 'request'>, url: string) => {
    stats.network++
    return pool.request(url, { headers: { accept: 'application/json' } })
  }

  /** Cached JSON GET; `null` = a definitive 404 (cached as such). */
  const getJson = async <T>(
    pool: Pick<ProxyPool, 'request'>,
    url: string,
    allow404 = false
  ): Promise<T | null> => {
    const key = `r-${createHash('sha1').update(url).digest('hex')}`
    const hit = await store.get<{ v: T | null }>(key)
    if (hit) {
      stats.cached++
      return hit.v
    }
    let res = await requestOnce(pool, url)
    for (
      let attempt = 1;
      res.status >= 500 && attempt < maxAttempts;
      attempt++
    ) {
      await wait(1_500 * attempt)
      res = await requestOnce(pool, url)
    }
    if (res.status === 404 && allow404) {
      await store.set(key, { v: null })
      return null
    }
    if ([403, 407, 429].includes(res.status))
      throw new MusicBanError(new URL(url).host, res.status)
    if (res.status >= 500)
      throw new TransientProviderError(
        `HTTP ${res.status} for ${new URL(url).host}`
      )
    if (res.status !== 200) throw new Error(`HTTP ${res.status} for ${url}`)
    const v = JSON.parse(res.text) as T
    await store.set(key, { v })
    return v
  }

  return {
    stats,
    async itunes(term: string, country: string): Promise<ItunesCandidate[]> {
      const json = await getJson<Parameters<typeof parseItunes>[0]>(
        itunes,
        itunesUrl(term, country)
      )
      return json ? parseItunes(json) : []
    },
    async musicbrainz(
      title: string,
      artist: string
    ): Promise<MusicBrainzCandidate[]> {
      const json = await brainzLimit(() =>
        getJson<Parameters<typeof parseMusicBrainz>[0]>(
          musicbrainz,
          musicBrainzUrl(title, artist)
        )
      )
      return json ? parseMusicBrainz(json) : []
    },
    async caaFront(releaseId: string): Promise<string | undefined> {
      const json = await brainzLimit(() =>
        getJson<Parameters<typeof parseCaaFront>[0]>(
          caa,
          caaIndexUrl(releaseId),
          true
        )
      )
      return json ? parseCaaFront(json) : undefined
    },
  }
}

export type MusicClient = ReturnType<typeof createMusicClient>
