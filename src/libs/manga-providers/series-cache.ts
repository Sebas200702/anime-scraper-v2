import type { KeyValueStore } from './kv-store.js'
import type { MangaSeriesRef } from './types.js'

/** Bump the version segment when the cached `MangaSeriesRef` shape changes. */
const KEY_PREFIX = 'manga:v1:series'
export const SERIES_CACHE_TTL_SECONDS = 7 * 24 * 60 * 60

const key = (providerId: string, malId: number): string =>
  `${KEY_PREFIX}:${providerId}:${malId}`

/** Reads a cached `MangaSeriesRef` for `(providerId, malId)`. Best effort. */
export const readSeriesCache = async (
  store: KeyValueStore,
  providerId: string,
  malId: number
): Promise<MangaSeriesRef | undefined> => {
  try {
    const raw = await store.get(key(providerId, malId))
    if (raw === undefined) return undefined
    const parsed: unknown = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return undefined
    }
    const record = parsed as Record<string, unknown>
    if (typeof record.ref !== 'string' || record.ref.trim() === '') {
      return undefined
    }
    if (typeof record.title !== 'string') return undefined
    const availableLanguages = Array.isArray(record.availableLanguages)
      ? record.availableLanguages.filter(
          (code): code is string => typeof code === 'string'
        )
      : undefined
    return {
      ref: record.ref,
      title: record.title,
      ...(availableLanguages !== undefined ? { availableLanguages } : {}),
    }
  } catch {
    return undefined
  }
}

/** Caches a positive `MangaSeriesRef` hit. Best effort, never throws. */
export const writeSeriesCache = async (
  store: KeyValueStore,
  providerId: string,
  malId: number,
  series: MangaSeriesRef
): Promise<void> => {
  try {
    await store.set(
      key(providerId, malId),
      JSON.stringify(series),
      SERIES_CACHE_TTL_SECONDS
    )
  } catch {
    // Caching is best effort.
  }
}
