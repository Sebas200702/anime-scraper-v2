import {
  type KitsuMappingsResponse,
  pickTvdbId,
} from '../../shared/kitsuMappings.js'
import { mapWithRetry } from '../../utils/mapWithRetry.js'
import { mappingsConfirmMal } from './kitsu.js'

export interface ResolvedMapping {
  kitsuId: number | null
  tvdbId: number | null
}

/** Efectos de red / DB inyectables: el resolver es puro y testeable offline. */
export interface ResolveDeps {
  lookupReference(
    malId: number
  ): Promise<{ kitsuId: number | null; tvdbId: number | null } | undefined>
  /** Cruce inverso exacto de Kitsu por MAL id. */
  kitsuReverse(malId: number): Promise<number | null>
  kitsuSearch(params: unknown): Promise<any>
  kitsuMappings(kitsuId: number): Promise<KitsuMappingsResponse>
  tvdbSearch(params: unknown): Promise<any>
}

export interface MappingPayload {
  mal_id: number
  title: string
  title_english?: string
  title_japanese?: string
  title_synonyms?: string[]
  year?: number
  type?: string
  kitsu_id?: number | null
}

const NONE: ResolvedMapping = { kitsuId: null, tvdbId: null }
const SEARCH_STRATEGIES = 3

const tvdbOf = async (
  deps: ResolveDeps,
  kitsuId: number
): Promise<number | null> => {
  try {
    return pickTvdbId(await deps.kitsuMappings(kitsuId))
  } catch {
    return null
  }
}

/** El candidato TVDB declara el MAL id propio en sus `remote_ids`. */
const tvdbConfirmsMal = (candidate: any, malId: number): boolean =>
  (candidate?.remote_ids ?? []).some(
    (r: { id?: string | number; sourceName?: string }) =>
      /myanimelist/i.test(r.sourceName ?? '') && Number(r.id) === malId
  )

/**
 * Resuelve `kitsu_id` / `tvdb_id` de un anime **solo con confirmación por MAL
 * id**: referencia → `kitsu_id` del payload verificado contra sus mappings →
 * cruce inverso de Kitsu → búsqueda por título con cada hit verificado.
 * Sin confirmación el resultado es `null`: mejor sin id que con uno ajeno.
 */
export const resolveAnimeMapping = async (
  payload: MappingPayload,
  deps: ResolveDeps
): Promise<ResolvedMapping> => {
  const malId = payload.mal_id

  const reference = await deps.lookupReference(malId).catch(() => undefined)
  if (reference) {
    const tvdbId =
      reference.tvdbId ??
      (reference.kitsuId ? await tvdbOf(deps, reference.kitsuId) : null)
    return { kitsuId: reference.kitsuId, tvdbId }
  }

  if (typeof payload.kitsu_id === 'number' && payload.kitsu_id > 0) {
    try {
      const mappings = await deps.kitsuMappings(payload.kitsu_id)
      if (mappingsConfirmMal(mappings, malId)) {
        return { kitsuId: payload.kitsu_id, tvdbId: pickTvdbId(mappings) }
      }
    } catch {
      // Sigue: sin verificar no se acepta.
    }
  }

  const reverse = await deps.kitsuReverse(malId).catch(() => null)
  if (reverse) return { kitsuId: reverse, tvdbId: await tvdbOf(deps, reverse) }

  const searched = await mapWithRetry(
    payload as never,
    async (params) => ({ json: await deps.kitsuSearch(params) }),
    null,
    undefined as never,
    SEARCH_STRATEGIES,
    async (candidate) => {
      try {
        return mappingsConfirmMal(
          await deps.kitsuMappings(Number(candidate.id)),
          malId
        )
      } catch {
        return false
      }
    }
  ).catch(() => null)
  if (searched) {
    const kitsuId = Number(searched)
    return { kitsuId, tvdbId: await tvdbOf(deps, kitsuId) }
  }

  const tvdb = await mapWithRetry(
    payload as never,
    async (params) => ({ json: await deps.tvdbSearch(params) }),
    null,
    undefined as never,
    SEARCH_STRATEGIES,
    async (candidate) => tvdbConfirmsMal(candidate, malId)
  ).catch(() => null)

  return tvdb ? { kitsuId: null, tvdbId: Number(tvdb) } : NONE
}
