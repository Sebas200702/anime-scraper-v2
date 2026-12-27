import type { ScrapingTask } from 'types/index.js'
import type { TvdbMovieResponse } from 'types/tvdbMoviesApi.js'
import type { TvdbSeriesResponse } from 'types/tvdbSeriesApi.js'
import { CONFIG } from '../config/config.js'
import { type ArtworkGate, artworkGate } from '../libs/artworkGate/index.js'
import { fetcher } from '../libs/fetcher.js'
import { SkippedTaskError } from '../libs/skippedTaskError.js'
import type { ProxyTarget } from '../libs/transport.js'
import { authenticate } from '../libs/tvdb.js'

/** `/extended` of one title, tagged with the kind it was read as. */
export const fetchTvdbExtended = async (
  tvdbId: number,
  kind: 'series' | 'movie',
  agent?: ProxyTarget
) => {
  const token = await authenticate()
  const endpoint = kind === 'movie' ? 'movies' : 'series'
  const url = `${CONFIG.TVDB_BASE}/${endpoint}/${tvdbId}/extended`

  const response = await fetcher<TvdbSeriesResponse | TvdbMovieResponse>({
    url,
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'User-Agent': 'anime-scraper/1.0',
    },
    agent,
  })

  return { ...response, recordType: kind }
}

export const fetchTvdbSeriesArtworks = async (
  task: ScrapingTask,
  agent?: ProxyTarget,
  gate: ArtworkGate = artworkGate
) => {
  const { tvdb_id, anime_id } = task.payload as {
    tvdb_id?: number
    anime_id?: number
  }

  if (!tvdb_id) {
    // Igual que KitSu: sin tvdb_id (lo aporta animeMapping) no hay endpoint.
    throw new SkippedTaskError('missing:tvdb_id')
  }
  if (!anime_id) throw new SkippedTaskError('missing:anime_id')

  const { kind, borrowed } = await gate.confirm(anime_id, 'tvdb', tvdb_id)
  const raw = await fetchTvdbExtended(
    tvdb_id,
    kind === 'movie' ? 'movie' : 'series',
    agent
  )
  return { ...raw, borrowed }
}
