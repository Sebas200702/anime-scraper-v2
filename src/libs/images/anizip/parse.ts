import { isProviderPlaceholderUrl } from '../../../shared/imagePlaceholders.js'
import type { NewMedia } from '../../../types/index.js'

export const ANIZIP_SOURCE = 'anizip'
/** ani.zip mostly mirrors TVDB artwork, so it ranks just below TVDB (30). */
export const ANIZIP_PRIORITY = 45
export const ANIZIP_BASE_URL = 'https://api.ani.zip'

/** coverType -> anime_media.media_type */
export const COVER_TYPE_TO_MEDIA_TYPE: Record<string, string> = {
  poster: 'poster',
  banner: 'banner',
  fanart: 'background',
  clearlogo: 'clearlogo',
}

export interface AnizipPayload {
  mappings?: {
    mal_id?: number | string | null
    thetvdb_id?: number | string | null
    themoviedb_id?: number | string | null
  } | null
  images?: { coverType?: string; url?: string }[] | null
}

/** What the cache keeps: the heavy `episodes` block is dropped. */
export interface AnizipCacheEntry {
  status: 'ok' | 'notfound'
  mal_id: number
  mappings?: AnizipPayload['mappings']
  images?: AnizipPayload['images']
  applied?: boolean
}

export const trimPayload = (
  malId: number,
  payload: AnizipPayload
): AnizipCacheEntry => ({
  status: 'ok',
  mal_id: malId,
  mappings: {
    mal_id: payload.mappings?.mal_id ?? null,
    thetvdb_id: payload.mappings?.thetvdb_id ?? null,
    themoviedb_id: payload.mappings?.themoviedb_id ?? null,
  },
  images: payload.images ?? [],
})

/**
 * TVDB serves `banners/blank/<id>.jpg` when a series has no banner; ani.zip
 * forwards it verbatim. It is a provider placeholder the shared S1 detector
 * does not know yet, so it is rejected here as well.
 */
export const isBlankArtwork = (url: string): boolean =>
  /\/banners\/blank\//i.test(url)

export interface ParsedImages {
  items: NewMedia[]
  /** The payload answered for a different MAL id than the one we asked. */
  idMismatch: boolean
  skippedPlaceholder: number
}

export const parseAnizipImages = (
  malId: number,
  payload: AnizipPayload
): ParsedImages => {
  const answered = Number(payload.mappings?.mal_id)
  if (answered !== malId) {
    return { items: [], idMismatch: true, skippedPlaceholder: 0 }
  }
  const seen = new Set<string>()
  const items: NewMedia[] = []
  let skippedPlaceholder = 0
  for (const image of payload.images ?? []) {
    const mediaType =
      COVER_TYPE_TO_MEDIA_TYPE[(image.coverType ?? '').toLowerCase()]
    const src = image.url?.trim()
    if (!mediaType || !src || !/^https:\/\//i.test(src)) continue
    if (isBlankArtwork(src) || isProviderPlaceholderUrl(src)) {
      skippedPlaceholder++
      continue
    }
    const key = `${mediaType}|${src}`
    if (seen.has(key)) continue
    seen.add(key)
    items.push({
      entityType: 'anime',
      entityId: malId,
      mediaType,
      src,
      size: null,
      source: ANIZIP_SOURCE,
      priority: ANIZIP_PRIORITY,
    })
  }
  return { items, idMismatch: false, skippedPlaceholder }
}
