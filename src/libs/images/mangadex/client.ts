import { createHash } from 'node:crypto'
import {
  type MangadexList,
  type MangadexManga,
  type SearchOutcome,
  coverListUrl,
  parseCoverList,
  searchUrl,
  verifySearch,
} from './parse.js'
import type { ProxyPool } from './pool.js'
import type { JsonStore } from './state.js'
import { TransientProviderError, isTransientStatus } from './transient.js'

export class MangadexBanError extends Error {
  constructor(status: number) {
    super(`MangaDex answered HTTP ${status} on every proxy tried; stopping`)
    this.name = 'MangadexBanError'
  }
}

export interface MangadexClientOptions {
  pool: Pick<ProxyPool, 'request'>
  store: JsonStore
}

export const createMangadexClient = ({
  pool,
  store,
}: MangadexClientOptions) => {
  const stats = { network: 0, cached: 0 }

  const getJson = async <T>(url: string): Promise<T> => {
    const key = `r-${createHash('sha1').update(url).digest('hex')}`
    const hit = await store.get<T>(key)
    if (hit) {
      stats.cached++
      return hit
    }
    stats.network++
    const res = await pool.request(url, {
      headers: { accept: 'application/json' },
    })
    if (res.status === 403 || res.status === 429 || res.status === 407)
      throw new MangadexBanError(res.status)
    if (isTransientStatus(res.status))
      throw new TransientProviderError(`MangaDex HTTP ${res.status}`)
    if (res.status !== 200) throw new Error(`MangaDex HTTP ${res.status}`)
    const json = JSON.parse(res.text) as T
    await store.set(key, json)
    return json
  }

  /** Tries each title until one yields a MAL-verified manga. */
  const findManga = async (
    malId: number,
    titles: string[]
  ): Promise<SearchOutcome> => {
    for (const title of [...new Set(titles.map((t) => t.trim()))].filter(
      Boolean
    )) {
      const outcome = verifySearch(
        malId,
        await getJson<MangadexList<MangadexManga>>(searchUrl(title))
      )
      if (outcome.kind !== 'none') return outcome
    }
    return { kind: 'none' }
  }

  const volumeCovers = async (mangaId: string): Promise<string[]> =>
    parseCoverList(
      mangaId,
      await getJson<Parameters<typeof parseCoverList>[1]>(coverListUrl(mangaId))
    )

  return { findManga, volumeCovers, stats }
}

export type MangadexClient = ReturnType<typeof createMangadexClient>
