/** Imagen de Kitsu ya resuelta a una URL (o ausente). */
export interface KitsuImages {
  /** Id de Kitsu del recurso (anime, manga, persona o personaje). */
  kitsuId: number
  poster?: string
  cover?: string
}

/** Mapping de MAL → recurso de Kitsu con sus imágenes. */
export interface KitsuMappedItem extends KitsuImages {
  malId: number
}

export interface KitsuCharacterImage {
  kitsuId: number
  malId: number
  image: string
}

export interface KitsuCharactersPage {
  characters: KitsuCharacterImage[]
  next: string | null
}

export type KitsuEntity = 'anime' | 'manga' | 'people' | 'characters'

export interface KitsuStats {
  requests: number
  cacheHits: number
  errors: number
  /** URLs de imagen reales vistas (antes de dedupe contra la DB). */
  found: number
  /** Filas realmente insertadas (en `--dry` siempre 0). */
  inserted: number
  /** Descartadas por hash de bytes (placeholder de Kitsu). */
  placeholderByHash: number
  /** Descartadas por regla de URL (S1). */
  placeholderByUrl: number
  /** Sin poder comprobar los bytes: se descartan por seguridad. */
  unverified: number
  /** `manga_external_ids.kitsu_id` rellenados. */
  mappedIdsFilled: number
  /** MAL ids de manga con más de un id de Kitsu: no se escribe `kitsu_id`. */
  ambiguousMapping: number
}

export const emptyStats = (): KitsuStats => ({
  requests: 0,
  cacheHits: 0,
  errors: 0,
  found: 0,
  inserted: 0,
  placeholderByHash: 0,
  placeholderByUrl: 0,
  unverified: 0,
  mappedIdsFilled: 0,
  ambiguousMapping: 0,
})
