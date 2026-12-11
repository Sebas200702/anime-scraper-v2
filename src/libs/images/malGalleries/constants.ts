/** Kinds of MAL picture galleries this module reads. */
export type GalleryKind = 'anime' | 'character' | 'people'

/** `entityType` of `saveMedia` for each gallery kind. */
export const ENTITY_TYPE: Record<GalleryKind, 'anime' | 'character' | 'staff'> =
  { anime: 'anime', character: 'character', people: 'staff' }

/** Gallery URL path suffix per kind. */
export const GALLERY_PATH: Record<GalleryKind, string> = {
  anime: 'pics',
  character: 'pictures',
  people: 'pictures',
}

export const MAL_ORIGIN = 'https://myanimelist.net'

/** `source` stored on every inserted row. */
export const GALLERY_SOURCE = 'mal'

/**
 * Priority of gallery extras. The current MAL main images sit at 25 (anime,
 * staff, some characters) or 20 (characters); 26 sorts right after them so the
 * existing main image keeps winning, while staying ahead of tvdb (30).
 */
export const GALLERY_PRIORITY = 26

export const GALLERY_MEDIA_TYPE = 'poster'

/** Minimum gap between two request starts through the same proxy. */
export const PROXY_MIN_GAP_MS = 1_000

/** Default requests in flight per proxy. */
export const DEFAULT_PER_PROXY = 3

export const CACHE_DIR = '.cache/images/mal-galleries'
