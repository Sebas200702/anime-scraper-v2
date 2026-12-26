import type { EpisodeProcessorResult, ScrapingTask } from '../types/index.js'
import type { Episodes } from '../types/kitsuApi.js'

/**
 * Mapea los episodios de Kitsu a `episode` **y a su miniatura**.
 *
 * Kitsu ya entregaba `attributes.thumbnail.original` (tipado en
 * `types/kitsuApi.ts`) y el mapper lo descartaba: por eso había 400k episodios
 * con texto y `episode_media` vacío. La app resuelve
 * `/media/episode/{id}/thumbnail` con `media_type = 'thumbnail'`
 * (`EPISODE_THUMBNAIL_MEDIA_TYPE` en anidev).
 */
export const processAnimeEpisodes = (
  rawData: { data: Episodes[] },
  task: ScrapingTask
) => {
  const { anime_id } = task.payload as { anime_id: number }

  const episodesResult: EpisodeProcessorResult = {
    episodes: rawData.data.map((episode) => ({
      animeId: anime_id,
      title:
        episode.attributes.titles.en_us ||
        episode.attributes.canonicalTitle ||
        '',
      number: episode.attributes.number,
      synopsis: episode.attributes.synopsis || '',
      duration: `${episode.attributes.length} min`,
      aired: episode.attributes.airdate,
    })),
    // Las miniaturas se guardan aparte: la tabla `episode_media` necesita el
    // `id` del episodio, que lo asigna la DB al insertarlo.
    episodeMedia: rawData.data
      .filter((episode) => episode.attributes.thumbnail?.original)
      .map((episode) => ({
        animeId: anime_id,
        number: episode.attributes.number,
        src: episode.attributes.thumbnail!.original,
      })),
  }
  return episodesResult
}

/** Margen alrededor del rango emitido del anime (días). */
export const EPISODE_RANGE_MARGIN_DAYS = 31
/** Mínimo de episodios con fecha para poder juzgar la lista. */
export const MIN_DATED_EPISODES = 2

const DAY_MS = 86_400_000

export interface AiredRange {
  airedFrom: Date | null
  airedTo: Date | null
}

/**
 * Kitsu devuelve la lista de la **temporada padre** para muchas secuelas: sus
 * episodios traen fechas de años anteriores. Si la mayoría de los episodios con
 * fecha cae fuera del rango emitido del anime (±31 días) la lista no es de este
 * anime y no debe escribirse (ani.zip rellena). Devuelve la razón o `undefined`.
 * Sin `airedFrom` no hay contra qué comparar: la lista se acepta.
 */
export const parentSeasonListReason = (
  episodes: { aired?: string | null }[],
  range: AiredRange | undefined
): string | undefined => {
  if (!range?.airedFrom) return undefined
  const margin = EPISODE_RANGE_MARGIN_DAYS * DAY_MS
  const min = range.airedFrom.getTime() - margin
  const max = range.airedTo ? range.airedTo.getTime() + margin : Infinity

  const dated = episodes
    .map((e) => (e.aired ? Date.parse(e.aired) : Number.NaN))
    .filter((t) => !Number.isNaN(t))
  if (dated.length < MIN_DATED_EPISODES) return undefined

  const outside = dated.filter((t) => t < min || t > max).length
  if (outside * 2 <= dated.length) return undefined
  return `kitsu:parent_season_list (${outside}/${dated.length} dated episodes outside the aired range ±${EPISODE_RANGE_MARGIN_DAYS}d)`
}

/** Título por defecto de Kitsu para un episodio sin datos (`Episode 13`). */
const DEFAULT_TITLE = /^episode\s+0*(\d+)$/i

/**
 * Kitsu inventa episodios por encima del total anunciado del anime: sin fecha,
 * sin título real y sin miniatura. Devuelve el resultado sin ellos. Si algún
 * episodio sobre el total tiene fecha, el total está desactualizado (One Piece)
 * y no se descarta nada; tampoco sin total (`null` o 0).
 */
export const dropExtraEpisodes = (
  result: EpisodeProcessorResult,
  total: number | null | undefined
): EpisodeProcessorResult => {
  if (!total || total <= 0) return result
  if (result.episodes.some((e) => e.number > total && e.aired)) return result

  const withThumbnail = new Set(result.episodeMedia?.map((m) => m.number))
  const isExtra = ({
    number,
    title,
  }: EpisodeProcessorResult['episodes'][0]) => {
    if (number <= total || withThumbnail.has(number)) return false
    const name = title?.trim() ?? ''
    return name === '' || Number(DEFAULT_TITLE.exec(name)?.[1]) === number
  }
  return { ...result, episodes: result.episodes.filter((e) => !isExtra(e)) }
}
