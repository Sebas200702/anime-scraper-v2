import { normalizeMediaType } from '../shared/mediaType.js'
import { isTvdbAnimated } from '../shared/tvdbAnimation.js'
import type {
  ArtworksProcessorResult,
  NewMedia,
  ScrapingTask,
} from '../types/index.js'
import { artworksTypes } from '../types/tvdbArtworks.js'
import type { TvdbMovieResponse } from '../types/tvdbMoviesApi.js'
import type { TvdbSeriesResponse } from '../types/tvdbSeriesApi.js'

function getTypeName(typeId: number, recordType: string) {
  if (recordType === 'season' && typeId === 6) return 'Banner (Season)'
  if (recordType === 'season' && typeId === 7) return 'Poster (Season)'
  const typeObj = artworksTypes.find(
    (t) => t.id === typeId && (!recordType || t.recordType === recordType)
  )
  return typeObj ? typeObj.name : String(typeId)
}

export function processTvdbSeriesArtworks(
  rawData: (TvdbMovieResponse | TvdbSeriesResponse) & {
    /** Kind the record was read as; wins over the payload. */
    recordType?: 'series' | 'movie'
    /** A movie reading its franchise series: never that series' posters. */
    borrowed?: boolean
  },
  task: ScrapingTask
) {
  const { anime_id, type } = task.payload as { anime_id: number; type?: string }
  // Payloads carry the MAL type ('Movie') or the TVDB kind ('movie').
  const recordType =
    rawData.recordType ?? (type?.toLowerCase() === 'movie' ? 'movie' : 'series')

  if (!rawData.data || !Array.isArray(rawData.data.artworks)) return []
  // Un tvdb_id mal mapeado a una serie de acción real no aporta arte.
  if (!isTvdbAnimated(rawData.data.genres)) return []

  const artworks: NewMedia[] = []
  for (const artwork of rawData.data.artworks) {
    // El vocabulario de TVDB no es el del catálogo: se normaliza y se descarta
    // lo que la app no entiende (p. ej. pósters de temporada).
    const mediaType = normalizeMediaType(getTypeName(artwork.type, recordType))
    if (!mediaType) continue
    if (rawData.borrowed && mediaType === 'poster') continue

    artworks.push({
      entityId: anime_id,
      entityType: 'anime',
      mediaType,
      src: artwork.image,
      size: 'default',
      language: artwork.language || null,
    })
  }

  const artworksResult: ArtworksProcessorResult & { borrowed?: boolean } = {
    artworks,
    ...(rawData.borrowed && { borrowed: true }),
  }
  return artworksResult
}
