import { MiruroParseError } from './miruro-error.js'
import { extractChunks, extractMiruroInlinePayloads } from './miruro-extract.js'
import type {
  MiruroEpisode,
  MiruroExternalIds,
  MiruroSkipTime,
  MiruroTitleInfo,
} from './miruro-types.js'

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

const textOrNull = (value: unknown): string | null =>
  typeof value === 'string' ? value : null

const countOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

interface AnimeMatch {
  readonly value: Record<string, unknown>
  readonly inClusterData: boolean
  /** El match vive bajo una clave `detail` (entrada inline de la página). */
  readonly inDetail: boolean
}

/**
 * Busca objetos anime (`id` string === token, `title` objeto y
 * `episode_counts`) en los payloads del SSR (chunks `.resolve` + entradas
 * inline de `kit.start`), marcando los que viven dentro de un `data` de
 * cluster o bajo un `detail`. En las fixtures grabadas el token canónico
 * aparece exactamente una vez como anime (en el `data` del cluster "show" o
 * en el `detail` inline de la página); los cards de recomendados/relaciones
 * de otros títulos comparten forma pero no token.
 */
const collectAnimeMatches = (
  payloads: readonly unknown[],
  expectedToken: string
): AnimeMatch[] => {
  const matches: AnimeMatch[] = []
  const walk = (
    value: unknown,
    inClusterData: boolean,
    inDetail: boolean
  ): void => {
    if (Array.isArray(value)) {
      for (const item of value) walk(item, inClusterData, inDetail)
      return
    }
    const record = asRecord(value)
    if (record === null) return
    if (
      record.id === expectedToken &&
      asRecord(record.title) !== null &&
      'episode_counts' in record
    ) {
      matches.push({ value: record, inClusterData, inDetail })
    }
    for (const [key, child] of Object.entries(record)) {
      walk(child, inClusterData || key === 'data', inDetail || key === 'detail')
    }
  }
  for (const payload of payloads) walk(payload, false, false)
  return matches
}

const mapAnime = (
  raw: Record<string, unknown>,
  token: string
): MiruroTitleInfo => {
  const externalIdsRaw = asRecord(raw.external_ids)
  if (externalIdsRaw === null) {
    throw new MiruroParseError(
      `el anime ${token} no trae external_ids en el SSR`
    )
  }
  const idLists: Array<[string, readonly string[]]> = []
  for (const [source, value] of Object.entries(externalIdsRaw)) {
    idLists.push([
      source,
      Array.isArray(value)
        ? value.filter((id): id is string => typeof id === 'string')
        : [],
    ])
  }
  const externalIds: MiruroExternalIds = Object.fromEntries(idLists)
  const slug = externalIds.animeschedule?.[0] ?? externalIds.anime_planet?.[0]
  if (slug === undefined) {
    throw new MiruroParseError(
      `el anime ${token} no trae slug en animeschedule/anime_planet`
    )
  }
  const title = asRecord(raw.title)
  const counts = asRecord(raw.episode_counts)
  if (title === null || counts === null) {
    throw new MiruroParseError(
      `el anime ${token} no trae title/episode_counts completos`
    )
  }
  return {
    token,
    slug,
    externalIds,
    titleRomaji: textOrNull(title.romaji),
    titleEnglish: textOrNull(title.english),
    titleNative: textOrNull(title.native),
    format: textOrNull(raw.format),
    status: textOrNull(raw.status),
    episodeCounts: {
      raw: countOrNull(counts.raw),
      sub: countOrNull(counts.sub),
      dub: countOrNull(counts.dub),
    },
    description: textOrNull(raw.description),
  }
}

/**
 * Parsea la página SSR `/info/<token>/<slug>` y devuelve la identidad del
 * título cuyo id de Miruro === `expectedToken` (S2). El token es opaco: se
 * devuelve tal cual y nunca se invierte. La identidad puede llegar por dos
 * transportes: los chunks `.resolve` (cluster "show") o la entrada inline de
 * `kit.start` bajo `detail` — el mismo load, mismos campos (verificado en
 * fixtures con ambos presentes). Preferencia: `detail` inline (la identidad
 * propia de la página); sin detail, cluster; sin nada de eso, cualquier
 * match único. Falla con MiruroParseError si el token no aparece como anime
 * o si aparece más de una vez sin poder desambiguarse — nunca un resultado
 * vacío silencioso.
 */
export const parseAnimeInfo = (
  html: string,
  expectedToken: string
): MiruroTitleInfo => {
  const payloads: unknown[] = [...extractChunks(html).values()]
  payloads.push(...extractMiruroInlinePayloads(html))
  const matches = collectAnimeMatches(payloads, expectedToken)
  const detailMatches = matches.filter((match) => match.inDetail)
  const clustered = matches.filter((match) => match.inClusterData)
  let pool: readonly AnimeMatch[]
  if (detailMatches.length > 0) {
    pool = detailMatches
  } else if (clustered.length > 0) {
    pool = clustered
  } else {
    pool = matches
  }
  if (pool.length !== 1) {
    throw new MiruroParseError(
      pool.length === 0
        ? `el token ${expectedToken} no aparece como anime en los payloads devalue del SSR`
        : `el token ${expectedToken} aparece ${pool.length} veces como anime; dato ambiguo`
    )
  }
  const [match] = pool
  if (match === undefined) {
    throw new MiruroParseError('match del anime no encontrado')
  }
  return mapAnime(match.value, expectedToken)
}

const looksLikeEpisodes = (value: unknown): boolean => {
  if (!Array.isArray(value)) return false
  return value.some(
    (inner) =>
      Array.isArray(inner) &&
      inner.some((item) => {
        const record = asRecord(item)
        return record !== null && 'episode_number' in record
      })
  )
}

const mapSkipTime = (raw: unknown): MiruroSkipTime => {
  const record = asRecord(raw)
  if (record === null)
    return { kind: null, startSeconds: null, endSeconds: null }
  return {
    kind: textOrNull(record.kind),
    startSeconds: countOrNull(record.start_seconds),
    endSeconds: countOrNull(record.end_seconds),
  }
}

const mapEpisode = (raw: unknown): MiruroEpisode => {
  const record = asRecord(raw)
  if (record === null) {
    throw new MiruroParseError('el episodio del chunk no es un objeto')
  }
  const episodeNumber = countOrNull(record.episode_number)
  if (episodeNumber === null) {
    throw new MiruroParseError('episodio sin episode_number numérico en el SSR')
  }
  const skipTimesRaw = record.skip_times
  return {
    episodeNumber,
    absoluteNumber: countOrNull(record.absolute_number),
    airedSeasonNumber: countOrNull(record.aired_season_number),
    kind: textOrNull(record.kind),
    canonType: textOrNull(record.canon_type),
    title: textOrNull(record.title),
    synopsis: textOrNull(record.synopsis),
    thumbnailUrl: textOrNull(record.thumbnail_url),
    airedOn: textOrNull(record.aired_on),
    durationSeconds: countOrNull(record.duration_seconds),
    finaleType: textOrNull(record.finale_type),
    skipTimes: Array.isArray(skipTimesRaw) ? skipTimesRaw.map(mapSkipTime) : [],
  }
}

/**
 * Parsea el array de episodios del SSR de `/info` (S3/S4). El chunk de
 * episodios se identifica por contenido (arrays de objetos con
 * `episode_number`), nunca por el id del chunk ni por su orden en el
 * documento, que varía entre páginas. Sin chunk de episodios, con un
 * episodio sin número, o con más de un chunk que califique, falla con
 * MiruroParseError — nunca 0 episodios silencioso.
 */
export const parseEpisodes = (html: string): readonly MiruroEpisode[] => {
  const candidates: Array<Array<unknown[]>> = []
  const payloads: unknown[] = [...extractChunks(html).values()]
  payloads.push(...extractMiruroInlinePayloads(html))
  for (const value of payloads) {
    if (looksLikeEpisodes(value)) candidates.push(value as Array<unknown[]>)
  }
  if (candidates.length !== 1) {
    throw new MiruroParseError(
      candidates.length === 0
        ? 'el SSR no trae chunk de episodios (array con episode_number)'
        : `el SSR trae ${candidates.length} chunks que parecen episodios; dato ambiguo`
    )
  }
  const [episodes] = candidates
  if (episodes === undefined) {
    throw new MiruroParseError('chunk de episodios no encontrado')
  }
  return episodes.flat().map(mapEpisode)
}
