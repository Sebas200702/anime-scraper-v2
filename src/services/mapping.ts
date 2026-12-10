import { CONFIG } from '../config/config.js'

import { fetcher } from '../libs/fetcher.js'
import type { MappingsPage } from '../libs/mappingReference/kitsu.js'
import type { ProxyTarget } from '../libs/transport.js'
import { authenticate } from '../libs/tvdb.js'
import type { KitsuMappingsResponse } from '../shared/kitsuMappings.js'
import { kisutTypeMapping, tvDbTypeMapping } from '../utils/typeMapping.js'

export const kitsuMapping = async (
  query?: {
    title: string
    year?: number
    type?: keyof typeof kisutTypeMapping
  },
  agent?: ProxyTarget
) => {
  if (!query || !agent) {
    throw new Error('Missing query or agent')
  }
  const { title, year, type } = query

  const typeMapping = type ? kisutTypeMapping[type] : undefined

  let url = `${CONFIG.KITSU_BASE}/anime?filter[text]=${encodeURIComponent(
    title
  )}`

  if (year) {
    url += `&filter[seasonYear]=${year}`
  }
  if (typeMapping) {
    url += `&filter[subtype]=${typeMapping}`
  }

  const response = await fetcher({
    url,
    method: 'GET',
    headers: {
      Accept: 'application/vnd.api+json',
      'User-Agent': 'anime-scraper/1.0',
    },
    agent,
    // Búsquedas: fail-fast (Kitsu responde en <2s por estos proxies; 30s solo
    // quema slots del trial en proxies colgados). Los reintentos conservan el
    // recall: mismo recall, mucho más rápido.
    timeoutMs: 10_000,
  })
  return response
}

/**
 * Mappings de un anime Kitsu por id directo (vía rápida, sin búsqueda).
 * Incluyen los ids externos (`thetvdb/series`, `myanimelist/anime`…).
 */
export const kitsuMappingsByAnimeId = async (
  kitsuId: number,
  agent?: ProxyTarget
) => {
  const response = await fetcher<KitsuMappingsResponse>({
    url: `${CONFIG.KITSU_BASE}/anime/${kitsuId}/mappings`,
    method: 'GET',
    headers: {
      Accept: 'application/vnd.api+json',
      'User-Agent': 'anime-scraper/1.0',
    },
    agent,
    timeoutMs: 10_000,
  })
  return response
}

const KITSU_HEADERS = {
  Accept: 'application/vnd.api+json',
  'User-Agent': 'anime-scraper/1.0',
}

/**
 * Cruce inverso exacto de Kitsu: MAL ids → items Kitsu (`include=item`). Hasta
 * 20 MAL ids por request. `agent` es opcional (Kitsu no exige proxy).
 */
export const kitsuReverseMappings = async (
  malIds: number[],
  agent?: ProxyTarget
) =>
  fetcher<MappingsPage>({
    url:
      `${CONFIG.KITSU_BASE}/mappings?filter[externalSite]=myanimelist/anime` +
      `&filter[externalId]=${malIds.join(',')}&include=item&page[limit]=20`,
    method: 'GET',
    headers: KITSU_HEADERS,
    agent,
    timeoutMs: 20_000,
    retry: { maxAttempts: 5 },
  })

/** Una página del barrido de mappings `thetvdb/series` (con su item Kitsu). */
export const kitsuTvdbSweepPage = async (offset: number, agent?: ProxyTarget) =>
  fetcher<MappingsPage>({
    url:
      `${CONFIG.KITSU_BASE}/mappings?filter[externalSite]=thetvdb/series` +
      `&include=item&page[limit]=20&page[offset]=${offset}`,
    method: 'GET',
    headers: KITSU_HEADERS,
    agent,
    timeoutMs: 20_000,
    retry: { maxAttempts: 5 },
  })

export const tvdbMapping = async (
  query?: { title: string; year?: number; type?: keyof typeof tvDbTypeMapping },
  agent?: ProxyTarget
) => {
  if (!query || !agent) {
    throw new Error('Missing query or agent')
  }
  const { title, year, type } = query
  const typeMapping = type ? tvDbTypeMapping[type] : undefined

  const token = await authenticate()

  let url = `${CONFIG.TVDB_BASE}/search?query=${encodeURIComponent(title)}`
  if (year) {
    url += `&year=${year}`
  }
  if (typeMapping) {
    url += `&type=${typeMapping}`
  }

  const response = await fetcher({
    url,
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'User-Agent': 'anime-scraper/1.0',
    },
    agent,
    timeoutMs: 10_000,
  })
  return response
}
