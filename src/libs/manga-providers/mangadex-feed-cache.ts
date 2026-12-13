import type { KeyValueStore } from './kv-store.js'
import type { RawMangaChapter } from './types.js'

/** Bump the version segment when the cached row shape changes. */
const KEY_PREFIX = 'mangadex:v1:feed'
export const FEED_CACHE_TTL_SECONDS = 6 * 60 * 60

const key = (mangaId: string, native: string): string =>
  `${KEY_PREFIX}:${mangaId}:${native}`

/** Cached rows per MangaDex language code; misses are simply absent. */
export const readFeedCache = async (
  store: KeyValueStore,
  mangaId: string,
  natives: readonly string[]
): Promise<Map<string, RawMangaChapter[]>> => {
  const hits = new Map<string, RawMangaChapter[]>()
  await Promise.all(
    natives.map(async (native) => {
      try {
        const raw = await store.get(key(mangaId, native))
        const parsed: unknown = raw === undefined ? undefined : JSON.parse(raw)
        if (Array.isArray(parsed)) hits.set(native, parsed as RawMangaChapter[])
      } catch {
        // A corrupt entry is a miss.
      }
    })
  )
  return hits
}

export const writeFeedCache = async (
  store: KeyValueStore,
  mangaId: string,
  native: string,
  rows: readonly RawMangaChapter[]
): Promise<void> => {
  try {
    await store.set(
      key(mangaId, native),
      JSON.stringify(rows),
      FEED_CACHE_TTL_SECONDS
    )
  } catch {
    // Caching is best effort.
  }
}
