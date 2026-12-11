import { type AnidbCache, bytesToXml } from '../../anidb/cache.js'
import {
  ANIDB_SPACING_MS,
  type AnidbFetch,
  buildAnidbUrl,
} from '../../anidb/source.js'

export interface CharacterSourceOptions {
  client: string
  clientver: string
  cache: AnidbCache
  fetchResponse: AnidbFetch
  fromCacheOnly?: boolean
  /** Hard cap of live HTTP requests for this run. */
  maxRequests?: number
  spacingMs?: number
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

const NOT_FOUND = /not found|no such anime/i

const errorOf = (xml: string) => {
  const match = /<error\b([^>]*)>([\s\S]*?)<\/error>/i.exec(xml)
  if (!match) return undefined
  return {
    code: /\bcode="(\d+)"/.exec(match[1]!)?.[1],
    text: match[2]!.trim(),
  }
}

/**
 * Guarded AniDB reader for the image run. Cache first; live calls strictly
 * sequential, one per `spacingMs`, no proxy (bans are tied to the client).
 * Stops the whole run (`stopReason`) on a ban, error 500/555, any other API
 * error except "not found", or any HTTP 5xx / non-200. `maxRequests` is a
 * budget, not a failure (`budgetReached`).
 */
export const createCharacterSource = (options: CharacterSourceOptions) => {
  const { client, clientver, cache, fetchResponse } = options
  const spacing = options.spacingMs ?? ANIDB_SPACING_MS
  const sleep =
    options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
  const now = options.now ?? Date.now
  const stats = { requested: 0, cached: 0 }
  let stopReason: string | undefined
  let budgetReached = false
  let nextAt = 0

  const get = async (aid: number): Promise<string | undefined> => {
    if (cache.has(aid)) {
      stats.cached++
      return cache.read(aid)
    }
    if (options.fromCacheOnly || stopReason) return undefined
    if (
      options.maxRequests !== undefined &&
      stats.requested >= options.maxRequests
    ) {
      budgetReached = true
      return undefined
    }
    const wait = nextAt - now()
    if (wait > 0) await sleep(wait)
    stats.requested++
    let response: Awaited<ReturnType<AnidbFetch>>
    try {
      response = await fetchResponse(buildAnidbUrl(aid, client, clientver))
    } catch (error) {
      stopReason = `request failed: ${error instanceof Error ? error.message : error}`
      return undefined
    }
    nextAt = now() + spacing
    if (response.status !== 200) {
      stopReason = `HTTP ${response.status}`
      return undefined
    }
    const xml = bytesToXml(response.bytes)
    const error = errorOf(xml)
    if (error && !NOT_FOUND.test(error.text)) {
      stopReason = `AniDB error ${error.code ?? ''}: ${error.text}`.replace(
        ' :',
        ':'
      )
      return undefined
    }
    await cache.write(aid, response.bytes)
    return xml
  }

  return {
    get,
    stats,
    get stopReason() {
      return stopReason
    },
    get budgetReached() {
      return budgetReached
    },
  }
}
