import {
  GRAPHQL_URL,
  buildGraphqlQuery,
  graphqlToRestShape,
} from './graphql.js'
import { parseAnimeThemesResponse } from './parse.js'
import type { ProxyPool } from './pool.js'
import { type JsonStore, createJsonStore } from './store.js'
import type { ParsedAnime } from './types.js'

export const API_BASE =
  'https://api.animethemes.moe/anime?filter[has]=resources&filter[site]=MyAnimeList'
const INCLUDE =
  'animethemes.song.artists,animethemes.animethemeentries.videos.audio,resources'
const MAX_PAGES = 5

/** The provider answered with something other than a usable page. */
export class AnimeThemesUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AnimeThemesUnavailableError'
  }
}

/** `auto` = REST, switching to GraphQL for good once REST answers 5xx. */
export type TransportChoice = 'auto' | 'rest' | 'graphql'

export interface ClientStats {
  requests: number
  graphqlRequests: number
  cacheHits: number
  singleFallbacks: number
}

export interface AnimeThemesClient {
  /** Anime per MAL id; `null` = AnimeThemes has no entry for that id. */
  get(malIds: number[]): Promise<Map<number, ParsedAnime | null>>
  stats: ClientStats
}

export const createAnimeThemesClient = ({
  pool,
  store = createJsonStore(),
  source = 'auto',
}: {
  pool: Pick<ProxyPool, 'request'>
  store?: JsonStore
  source?: TransportChoice
}): AnimeThemesClient => {
  const stats: ClientStats = {
    requests: 0,
    graphqlRequests: 0,
    cacheHits: 0,
    singleFallbacks: 0,
  }
  let restDown = source === 'graphql'

  const fetchGraphql = async (ids: number[]): Promise<ParsedAnime[]> => {
    stats.requests++
    stats.graphqlRequests++
    const res = await pool.request(
      GRAPHQL_URL,
      {
        method: 'POST',
        body: JSON.stringify({ query: buildGraphqlQuery(ids) }),
        headers: { 'content-type': 'application/json' },
      },
      4
    )
    if (res.status !== 200) {
      throw new AnimeThemesUnavailableError(`GraphQL HTTP ${res.status}`)
    }
    let json: unknown
    try {
      json = JSON.parse(res.text)
    } catch {
      throw new AnimeThemesUnavailableError('GraphQL non-JSON answer')
    }
    const errors = (json as { errors?: unknown[] }).errors
    if (Array.isArray(errors) && errors.length > 0) {
      throw new AnimeThemesUnavailableError('GraphQL returned errors')
    }
    return parseAnimeThemesResponse(graphqlToRestShape(json), ids)
  }

  const fetchRest = async (ids: number[]): Promise<ParsedAnime[]> => {
    const size = Math.min(100, Math.max(ids.length, 1))
    let url: string | null =
      `${API_BASE}&filter[external_id]=${ids.join(',')}&include=${INCLUDE}&page[size]=${size}`
    const found: ParsedAnime[] = []
    for (let page = 0; url && page < MAX_PAGES; page++) {
      stats.requests++
      const res = await pool.request(url, {}, 4)
      if (res.status !== 200) {
        throw new AnimeThemesUnavailableError(`HTTP ${res.status}`)
      }
      let json: unknown
      try {
        json = JSON.parse(res.text)
      } catch {
        throw new AnimeThemesUnavailableError('non-JSON answer')
      }
      found.push(...parseAnimeThemesResponse(json, ids))
      const next = (json as { links?: { next?: unknown } }).links?.next
      url = typeof next === 'string' && next ? next : null
    }
    return found
  }

  const fetchPages = async (ids: number[]): Promise<ParsedAnime[]> => {
    if (!restDown) {
      try {
        return await fetchRest(ids)
      } catch (error) {
        if (source === 'rest') throw error
        restDown = true
      }
    }
    return fetchGraphql(ids)
  }

  const fetchIds = async (ids: number[]): Promise<ParsedAnime[]> => {
    const wanted = new Set(ids)
    const found = (await fetchPages(ids)).filter((a) => wanted.has(a.malId))
    if (found.length > 0 || ids.length === 1) return found
    // A comma list that matches nothing is more likely an unsupported filter
    // than 25 anime without themes: ask one by one and never cache a negative.
    stats.singleFallbacks++
    const each: ParsedAnime[] = []
    for (const id of ids)
      each.push(...(await fetchPages([id])).filter((a) => a.malId === id))
    return each
  }

  const get: AnimeThemesClient['get'] = async (malIds) => {
    const out = new Map<number, ParsedAnime | null>()
    const missing: number[] = []
    for (const id of malIds) {
      const cached = await store.get<{ anime: ParsedAnime | null }>(
        `anime-${id}`
      )
      if (cached) {
        stats.cacheHits++
        out.set(id, cached.anime)
      } else missing.push(id)
    }
    if (missing.length === 0) return out
    const found = await fetchIds(missing)
    const byId = new Map(found.map((a) => [a.malId, a]))
    for (const id of missing) {
      const anime = byId.get(id) ?? null
      await store.set(`anime-${id}`, { anime })
      out.set(id, anime)
    }
    return out
  }

  return { get, stats }
}
