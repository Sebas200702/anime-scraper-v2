import type { KitsuMappingsResponse } from '../../shared/kitsuMappings.js'

interface MappingResource {
  attributes?: { externalSite?: string; externalId?: string }
  relationships?: { item?: { data?: { type?: string; id?: string } } }
}

export interface MappingsPage {
  data?: MappingResource[]
  meta?: { count?: number }
}

const animeItemId = (resource: MappingResource): number | null => {
  const item = resource.relationships?.item?.data
  if (item?.type !== 'anime') return null
  const id = Number(item.id)
  return Number.isInteger(id) && id > 0 ? id : null
}

/**
 * Respuesta de `/mappings?filter[externalSite]=myanimelist/anime&filter[externalId]=a,b
 * &include=item` → MAL id → kitsu id. Descarta items que no son anime (Kitsu
 * tiene mappings cruzados a manga) y MAL ids que apuntan a más de un anime
 * (ambiguo: mejor sin id que con uno ajeno).
 */
export const parseKitsuReverse = (page: MappingsPage): Map<number, number> => {
  const found = new Map<number, number>()
  const ambiguous = new Set<number>()
  for (const resource of page.data ?? []) {
    const malId = Number(resource.attributes?.externalId)
    const kitsuId = animeItemId(resource)
    if (!Number.isInteger(malId) || malId <= 0 || kitsuId === null) continue
    if (found.has(malId) && found.get(malId) !== kitsuId) ambiguous.add(malId)
    found.set(malId, kitsuId)
  }
  for (const malId of ambiguous) found.delete(malId)
  return found
}

/** Página del barrido `thetvdb/series` → pares kitsu id / tvdb id válidos. */
export const parseKitsuTvdbSweep = (page: MappingsPage) => {
  const rows: { kitsuId: number; tvdbId: number }[] = []
  for (const resource of page.data ?? []) {
    const kitsuId = animeItemId(resource)
    const tvdbId = Number(resource.attributes?.externalId)
    if (kitsuId === null || !Number.isInteger(tvdbId) || tvdbId <= 0) continue
    rows.push({ kitsuId, tvdbId })
  }
  return { rows, count: page.meta?.count ?? 0 }
}

/**
 * ¿Los mappings de un anime Kitsu (`/anime/{id}/mappings`) lo atan a este MAL
 * id? Es la verificación MAL-keyed de un hit de búsqueda por título.
 */
export const mappingsConfirmMal = (
  mappings: KitsuMappingsResponse | null | undefined,
  malId: number
): boolean =>
  (mappings?.data ?? []).some(
    (m) =>
      m.attributes?.externalSite === 'myanimelist/anime' &&
      Number(m.attributes.externalId) === malId
  )
