/**
 * Numbers the queued TMDB task may have read for a banner no stored id
 * explains: the movie ids of the anime, which `/tv/{id}` served as another
 * title. A traced title owns a row only when it lists the file.
 */
import { TMDB_BASE, tmdbApiKey } from '../../../services/tmdb.js'
import { createJsonStore } from '../anizip/state.js'
import { attribute } from './attribute.js'
import type { Catalogue } from './data.js'
import { createClient } from './http.js'
import { CACHE_DIR, fetchMissing, ownerKey } from './ownerCache.js'
import type { Reference } from './reference.js'
import { TMDB_CONCURRENCY, loadTmdbOwner } from './tmdbOwner.js'

const store = createJsonStore(`${CACHE_DIR}/search`)
const get = createClient('TMDB', TMDB_CONCURRENCY, async () => ({
  Accept: 'application/json',
}))

/** Movie ids TMDB search lists for any title of the anime. */
const searchMovies = async (catalogue: Catalogue, malId: number) => {
  const cached = await store.get<number[]>(String(malId))
  if (cached) return cached
  const anime = catalogue.anime.get(malId)
  const titles = [anime?.title, anime?.titleEnglish, anime?.titleJapanese]
  const ids = new Set<number>()
  for (const title of new Set(titles.filter(Boolean) as string[])) {
    const found = await get<{ results?: { id: number }[] }>(
      `${TMDB_BASE}/search/movie?api_key=${encodeURIComponent(tmdbApiKey())}` +
        `&query=${encodeURIComponent(title)}`
    )
    for (const { id } of (found?.results ?? []).slice(0, 8)) ids.add(id)
  }
  await store.set(String(malId), [...ids])
  return [...ids]
}

export const traceBanners = async (
  catalogue: Catalogue,
  ids: number[],
  reference: Reference | null
) => {
  const open: number[] = []
  for (const malId of ids) {
    const { unattributed } = await attribute(catalogue, malId)
    if (unattributed.some((row) => row.src.includes('/t/p/w1280/')))
      open.push(malId)
  }
  console.log(`tracing banners of ${open.length} anime`)
  const traced = new Map<number, number[]>()
  const queue = [...open]
  const worker = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      const listed = reference?.byMal.get(id)?.tmdb ?? []
      traced.set(id, [
        ...new Set([
          ...(await searchMovies(catalogue, id)),
          ...listed.filter((r) => r.kind === 'movie').map((r) => r.id),
        ]),
      ])
    }
  }
  await Promise.all(Array.from({ length: TMDB_CONCURRENCY }, worker))
  await fetchMissing(
    [...traced.values()].flat().map((id) => ownerKey('tmdb', 'tv', id)),
    loadTmdbOwner,
    TMDB_CONCURRENCY
  )
  catalogue.tracedTmdb = traced
}
