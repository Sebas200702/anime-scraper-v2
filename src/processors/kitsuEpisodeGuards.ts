import type { EpisodeProcessorResult } from '../types/index.js'

/** Margen alrededor del rango emitido del anime (días). */
export const EPISODE_RANGE_MARGIN_DAYS = 31
/** Mínimo de episodios con fecha para poder juzgar la lista. */
export const MIN_DATED_EPISODES = 2
/** Días tras `airedTo` en que se sigue creyendo en él para un anime en emisión. */
export const AIRING_END_GRACE_DAYS = 14

/**
 * Controles sobre las listas de episodios de Kitsu antes de escribirlas. Son
 * funciones puras: la fecha actual (`today`) siempre llega como parámetro.
 */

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

export type AnimeAiring = AiredRange & {
  episodes: number | null
  status: string | null
}

const day = (date: Date) => date.toISOString().slice(0, 10)

/**
 * El final del anime (y con él su total) es fiable cuando hay `airedTo` y el
 * anime ya terminó o esa fecha es hoy o posterior. En un anime en emisión se
 * admiten además `AIRING_END_GRACE_DAYS` días, porque el estado se refresca
 * después del final; pasado ese plazo, `airedTo` está desactualizado.
 */
export const hasConfirmedEnd = (
  airing: Pick<AnimeAiring, 'status' | 'airedTo'> | undefined,
  today: Date
): boolean => {
  if (!airing?.airedTo) return false
  if (airing.status === 'Finished Airing') return true
  const grace = airing.status === 'Currently Airing' ? AIRING_END_GRACE_DAYS : 0
  const trustedUntil = new Date(airing.airedTo.getTime() + grace * DAY_MS)
  return day(trustedUntil) >= day(today)
}

/**
 * Un anime sin estrenar no puede tener la lista entera en el pasado: si algún
 * episodio es anterior a hoy en más de 31 días y ninguno es de hoy o posterior,
 * la lista es de otro anime.
 */
export const foreignListReason = (
  episodes: { aired?: string | null }[],
  status: string | null | undefined,
  today: Date
): string | undefined => {
  if (status !== 'Not yet aired') return undefined
  const now = Date.parse(day(today))
  const min = now - EPISODE_RANGE_MARGIN_DAYS * DAY_MS
  const dated = episodes.flatMap((e) => (e.aired ? [Date.parse(e.aired)] : []))
  if (dated.some((t) => t >= now)) return undefined
  const past = dated.filter((t) => t < min).length
  if (past === 0) return undefined
  return `kitsu:foreign_list (not yet aired, ${past} episodes dated more than ${EPISODE_RANGE_MARGIN_DAYS}d ago and none upcoming)`
}

/**
 * Fechas de los episodios hasta el total, solo si hay al menos
 * `MIN_DATED_EPISODES` y son todas distintas: con estrenos el mismo día (OVAs,
 * películas partidas) una fecha repetida no delata nada.
 */
const announcedDates = (
  episodes: EpisodeProcessorResult['episodes'],
  total: number
): Set<string> => {
  const dates = episodes.flatMap((e) =>
    e.number <= total && e.aired ? [e.aired] : []
  )
  const distinct = new Set(dates)
  const isSchedule =
    dates.length >= MIN_DATED_EPISODES && distinct.size === dates.length
  return isSchedule ? distinct : new Set()
}

/**
 * Kitsu inventa episodios por encima del total anunciado del anime: sin título
 * real y sin miniatura. Devuelve el resultado sin ellos (ni su media). Sin
 * total (`null` o 0) no se descarta nada.
 *
 * Sin final confirmado (ver `hasConfirmedEnd`), un episodio con fecha sobre el
 * total indica que este está desactualizado (One Piece) y no se descarta nada.
 * Con final confirmado se descartan también los placeholders con fecha y los
 * episodios que repiten la fecha de uno anterior al total.
 */
export const dropExtraEpisodes = (
  result: EpisodeProcessorResult,
  total: number | null | undefined,
  confirmedEnd = false
): EpisodeProcessorResult => {
  if (!total || total <= 0) return result
  const stale =
    !confirmedEnd && result.episodes.some((e) => e.number > total && e.aired)
  if (stale) return result

  const repeated = confirmedEnd
    ? announcedDates(result.episodes, total)
    : new Set<string>()
  const withThumbnail = new Set(result.episodeMedia?.map((m) => m.number))
  const isExtra = ({
    number,
    title,
    aired,
  }: EpisodeProcessorResult['episodes'][0]) => {
    if (number <= total) return false
    if (aired && repeated.has(aired)) return true
    if (withThumbnail.has(number)) return false
    const name = title?.trim() ?? ''
    if (name === '') return true
    const numbered = DEFAULT_TITLE.exec(name)
    if (!numbered) return false
    return confirmedEnd || Number(numbered[1]) === number
  }

  const dropped = new Set(result.episodes.filter(isExtra).map((e) => e.number))
  return {
    ...result,
    episodes: result.episodes.filter((e) => !isExtra(e)),
    episodeMedia: result.episodeMedia?.filter((m) => !dropped.has(m.number)),
  }
}

/**
 * Razón para rechazar la lista entera (ajena o de la temporada padre), o
 * `undefined`. Un anime sin estrenar con algún episodio de hoy o posterior
 * conserva su lista: las fechas pasadas sueltas son errores de Kitsu.
 */
export const kitsuListRejectionReason = (
  episodes: { aired?: string | null }[],
  airing: AnimeAiring | undefined,
  today: Date
): string | undefined => {
  const upcoming =
    airing?.status === 'Not yet aired' &&
    episodes.some((e) => e.aired && e.aired >= day(today))
  if (upcoming) return undefined
  return (
    foreignListReason(episodes, airing?.status, today) ??
    parentSeasonListReason(episodes, airing)
  )
}
