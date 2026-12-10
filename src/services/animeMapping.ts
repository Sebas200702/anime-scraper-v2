import type { ScrapingTask } from 'types/index.js'
import { parseKitsuReverse } from '../libs/mappingReference/kitsu.js'
import {
  type MappingPayload,
  resolveAnimeMapping,
} from '../libs/mappingReference/resolve.js'
import type { ProxyTarget } from '../libs/transport.js'
import { mappingReferenceRepository } from '../repositories/mappingReference.js'
import { createRateLimiter } from '../utils/rateLimit.js'
import {
  kitsuMapping,
  kitsuMappingsByAnimeId,
  kitsuReverseMappings,
  tvdbMapping,
} from './mapping.js'

// Techo agregado para el backfill (10 IPs): la cuota por IP la sigue aplicando
// el `RateGate` por (host, IP). El 1/s anterior serializaba todas las búsquedas
// aunque hubiera 100 IPs disponibles (fosil de la era worker_threads).
const kitsuLimiter = createRateLimiter(10, 600)
const tvdbLimiter = createRateLimiter(10, 600)

/**
 * Resuelve `kitsu_id`/`tvdb_id` **solo con confirmación por MAL id** (ver
 * `resolveAnimeMapping`): un hit de `filter[text]` ya no se guarda sin
 * verificar que sus mappings de Kitsu apunten al mismo MAL id.
 */
export const fetchAnimeMapping = async (
  task: ScrapingTask,
  agent: ProxyTarget
) => {
  const payload = {
    ...(task.payload as Omit<MappingPayload, 'mal_id'>),
    // entityId "anime_mapping_123" → 123
    mal_id: Number(task.entityId.replace('anime_mapping_', '')),
  } as MappingPayload

  return resolveAnimeMapping(payload, {
    lookupReference: (malId) => mappingReferenceRepository.findByMalId(malId),
    kitsuReverse: async (malId) => {
      await kitsuLimiter()
      const found = parseKitsuReverse(
        await kitsuReverseMappings([malId], agent)
      )
      return found.get(malId) ?? null
    },
    kitsuSearch: async (params) => {
      await kitsuLimiter()
      return kitsuMapping(params as never, agent)
    },
    kitsuMappings: async (kitsuId) => {
      await kitsuLimiter()
      return kitsuMappingsByAnimeId(kitsuId, agent)
    },
    tvdbSearch: async (params) => {
      await tvdbLimiter()
      return tvdbMapping(params as never, agent)
    },
  })
}
