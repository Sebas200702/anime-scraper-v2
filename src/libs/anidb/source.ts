import { type AnidbCache, bytesToXml } from './cache.js'
import { readAnidbError } from './parse.js'

export const ANIDB_URL = 'http://api.anidb.net:9001/httpapi'
export const ANIDB_SPACING_MS = 2_500

export interface AnidbResponse {
  status: number
  bytes: Uint8Array
}

export type AnidbFetch = (url: string) => Promise<AnidbResponse>

export interface AnidbSourceOptions {
  client: string
  clientver: string
  cache: AnidbCache
  fetchResponse: AnidbFetch
  fromCacheOnly?: boolean
  spacingMs?: number
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

export const buildAnidbUrl = (aid: number, client: string, ver: string) =>
  `${ANIDB_URL}?request=anime&client=${encodeURIComponent(client)}&clientver=${encodeURIComponent(ver)}&protover=1&aid=${aid}`

export const defaultFetchResponse: AnidbFetch = async (url) => {
  const res = await fetch(url, {
    headers: { 'Accept-Encoding': 'gzip' },
    signal: AbortSignal.timeout(40_000),
  })
  return { status: res.status, bytes: new Uint8Array(await res.arrayBuffer()) }
}

/**
 * Sequential AniDB source: cache first (an aid is never requested twice),
 * network at most once per `spacingMs`. Stops for good (`stopReason`) on a
 * "banned" `<error>` or two consecutive HTTP 5xx.
 */
export const createAnidbSource = (options: AnidbSourceOptions) => {
  const { client, clientver, cache, fetchResponse } = options
  const spacing = options.spacingMs ?? ANIDB_SPACING_MS
  const sleep =
    options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
  const now = options.now ?? Date.now
  const stats = { requested: 0, cached: 0 }
  let stopReason: string | undefined
  let nextAt = 0
  let serverErrors = 0

  const get = async (aid: number): Promise<string | undefined> => {
    if (cache.has(aid)) {
      stats.cached++
      return cache.read(aid)
    }
    if (options.fromCacheOnly || stopReason) return undefined
    const wait = nextAt - now()
    if (wait > 0) await sleep(wait)
    nextAt = now() + spacing
    stats.requested++
    const { status, bytes } = await fetchResponse(
      buildAnidbUrl(aid, client, clientver)
    )
    if (status >= 500) {
      if (++serverErrors >= 2) stopReason = `HTTP ${status} twice in a row`
      return undefined
    }
    serverErrors = 0
    if (status !== 200) return undefined
    const xml = bytesToXml(bytes)
    const error = readAnidbError(xml)
    if (error && /banned/i.test(error)) {
      stopReason = `AniDB error: ${error}`
      return undefined
    }
    if (error && !/not found/i.test(error)) return undefined
    await cache.write(aid, bytes)
    return xml
  }

  return {
    get,
    stats,
    get stopReason() {
      return stopReason
    },
  }
}
