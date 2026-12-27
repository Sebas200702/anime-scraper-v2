import { CONFIG } from '../../../config/config.js'
import { authenticate } from '../../tvdb.js'
/** Episode contamination from the TVDB series the episode pipeline read. */
import { createJsonStore } from '../anizip/state.js'
import { type Catalogue, relatedAnime } from './data.js'
import { type ForeignSeries, contamination } from './episodeMatch.js'
import type { Finding } from './evaluate.js'
import { createClient } from './http.js'
import { judge } from './identity.js'
import { CACHE_DIR, fetchMissing, ownerKey, readOwner } from './ownerCache.js'
import { TVDB_CONCURRENCY, loadTvdbOwner } from './tvdbOwner.js'
import { parseArtworkUrl } from './urls.js'

const store = createJsonStore(`${CACHE_DIR}/episodes`)
const get = createClient('TVDB', TVDB_CONCURRENCY, async () => ({
  Authorization: `Bearer ${await authenticate()}`,
}))

/** Default and English episode lists of a series (first 2,000 episodes). */
const seriesEpisodes = async (id: number): Promise<ForeignSeries> => {
  const cached = await store.get<ForeignSeries>(String(id))
  if (cached) return cached
  const series: ForeignSeries = { id, episodes: [] }
  for (const language of ['', '/eng'])
    for (let page = 0; page < 4; page++) {
      const json = await get<{
        data?: { episodes?: ForeignSeries['episodes'] }
      }>(
        `${CONFIG.TVDB_BASE}/series/${id}/episodes/default${language}?page=${page}`
      )
      const list = json?.data?.episodes ?? []
      for (const { number, name, aired, image } of list)
        series.episodes.push({ number, name, aired, image })
      if (list.length < 500) break
    }
  await store.set(String(id), series)
  return series
}

/** Series ids an anime's episode data may come from. */
const seriesOf = (catalogue: Catalogue, malId: number): number[] => {
  const ids = new Set<number>()
  const stored = catalogue.stored.get(malId)?.tvdb
  if (stored) ids.add(stored)
  for (const episode of catalogue.episodes?.get(malId) ?? [])
    for (const src of episode.thumbs) {
      const ref = parseArtworkUrl(src)
      if (ref?.provider === 'tvdb' && ref.kind === 'series' && ref.id)
        ids.add(ref.id)
    }
  return [...ids]
}

export const measureEpisodes = async (
  catalogue: Catalogue,
  ids: number[],
  findings: Finding[]
) => {
  const withEpisodes = ids.filter((id) => catalogue.episodes?.has(id))
  await fetchMissing(
    withEpisodes.flatMap((malId) =>
      seriesOf(catalogue, malId).map((id) => ownerKey('tvdb', 'series', id))
    ),
    loadTvdbOwner,
    TVDB_CONCURRENCY
  )
  const rows: {
    malId: number
    series: number[]
    thumbnails: number
    titles: number
    dates: number
  }[] = []
  for (const malId of withEpisodes) {
    const anime = catalogue.anime.get(malId)
    if (!anime) continue
    const related = relatedAnime(catalogue, malId)
    const foreign: number[] = []
    for (const id of seriesOf(catalogue, malId)) {
      const key = ownerKey('tvdb', 'series', id)
      const owner = (await readOwner(key))?.owner
      if (!owner || judge(anime, owner, related).verdict !== 'foreign') continue
      const listed = findings.some(
        (f) => f.malId === malId && f.key === key && f.verdict !== 'foreign'
      )
      if (!listed) foreign.push(id)
    }
    if (foreign.length === 0) continue
    const found = contamination(
      catalogue.episodes?.get(malId) ?? [],
      await Promise.all(foreign.map(seriesEpisodes))
    )
    if (found.thumbnails + found.titles + found.dates > 0)
      rows.push({ malId, series: foreign, ...found })
  }
  const total = (field: 'thumbnails' | 'titles' | 'dates') => ({
    anime: rows.filter((row) => row[field] > 0).length,
    episodes: rows.reduce((sum, row) => sum + row[field], 0),
  })
  return {
    summary: {
      thumbnails: total('thumbnails'),
      titles: total('titles'),
      dates: total('dates'),
    },
    rows,
  }
}
