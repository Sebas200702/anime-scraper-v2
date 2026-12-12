/**
 * TheTVDB series artwork for every anime that maps to the series.
 *
 * TVDB models a show as one series with seasons while MAL lists each season
 * as its own anime, so several anime share one `tvdb_id`. The queued
 * `tvdbSeriesArtworks` task is keyed by series (`tvdb_artworks_<tvdbId>`),
 * so only the first anime of a series ever got its artwork: Shingeki no
 * Kyojin (16498) had none while its second season (25777) had all 11 logos.
 * Here a series is fetched once and its artwork offered to every anime that
 * shares it; rows an anime already has are skipped by `insertFresh`.
 */
import { processTvdbSeriesArtworks } from '../../../processors/tvdbSeriesArtworks.js'
import type { NewMedia, ScrapingTask } from '../../../types/index.js'
import type { TvdbMovieResponse } from '../../../types/tvdbMoviesApi.js'
import type { TvdbSeriesResponse } from '../../../types/tvdbSeriesApi.js'

export const TVDB_SOURCE = 'tvdb'

/** One TVDB series and the anime that map to it. */
export interface SharedSeries {
  tvdbId: number
  /** `Movie` only when every anime of the series is a movie. */
  type: string | null
  /** Media types each anime of the series is missing (anime id -> types). */
  missing: Record<string, string[]>
}

/**
 * Series-level media types filled per anime, with the most rows kept per
 * type. Only gaps are filled: posters and banners stay per season, and a
 * type the anime already has is left alone.
 */
export const SHARED_TYPE_CAPS: Readonly<Record<string, number>> = {
  clearlogo: 8,
  background: 10,
  clearart: 4,
}

const LANGUAGE_RANK: Readonly<Record<string, number>> = { eng: 0, jpn: 1 }
const languageRank = (item: NewMedia) => LANGUAGE_RANK[item.language ?? ''] ?? 2

/** Fills each anime's missing types, English then Japanese art first. */
export const artworksForSeries = (
  raw: TvdbSeriesResponse | TvdbMovieResponse,
  series: SharedSeries
): NewMedia[] => {
  const type = series.type === 'Movie' ? 'movie' : 'series'
  return Object.entries(series.missing).flatMap(([animeId, types]) => {
    const result = processTvdbSeriesArtworks(raw, {
      payload: { anime_id: Number(animeId), type },
    } as unknown as ScrapingTask)
    const artworks = Array.isArray(result) ? result : result.artworks
    return types.flatMap((mediaType) =>
      artworks
        .filter((item) => item.mediaType === mediaType)
        .sort((a, b) => languageRank(a) - languageRank(b))
        .slice(0, SHARED_TYPE_CAPS[mediaType] ?? 0)
    )
  })
}
