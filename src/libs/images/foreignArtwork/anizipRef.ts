/** ani.zip mappings as a second reference (keyless, direct, cached). */
import { createAnizipClient } from '../anizip/client.js'
import { createJsonStore } from '../anizip/state.js'
import { transportGet } from '../wikidata/http.js'
import { CACHE_DIR } from './ownerCache.js'
import type { RefIds } from './reference.js'

const client = createAnizipClient({
  pool: { request: transportGet },
  store: createJsonStore(`${CACHE_DIR}/anizip`),
})

export const anizipReference = async (
  malIds: number[],
  concurrency = 4
): Promise<Map<number, RefIds>> => {
  const found = new Map<number, RefIds>()
  const queue = [...malIds]
  let done = 0
  let failed = 0
  const worker = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      try {
        const { mappings } = await client.get(id)
        if (Number(mappings?.mal_id) !== id) continue
        const tvdb = Number(mappings?.thetvdb_id)
        const tmdb = Number(mappings?.themoviedb_id)
        found.set(id, {
          tvdb: tvdb ? [{ kind: 'series', id: tvdb }] : [],
          // ani.zip does not say whether the TMDB id is a show or a movie.
          tmdb: tmdb
            ? (['tv', 'movie'] as const).map((kind) => ({ kind, id: tmdb }))
            : [],
        })
      } catch (error) {
        if (error instanceof Error && error.name === 'AnizipBanError')
          throw error
        failed++
      }
      if (++done % 500 === 0) console.log(`  ani.zip ${done}`)
    }
  }
  console.log(`asking ani.zip about ${malIds.length} anime`)
  await Promise.all(Array.from({ length: concurrency }, worker))
  if (failed > 0) console.warn(`${failed} ani.zip lookups failed`)
  return found
}
