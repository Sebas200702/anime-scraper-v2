import { sql } from 'drizzle-orm'
import { inArray } from 'drizzle-orm'
import { db } from '../libs/db.js'
import {
  type AnimeAiring,
  dropExtraEpisodes,
  hasConfirmedEnd,
  kitsuListRejectionReason,
} from '../processors/kitsuEpisodeGuards.js'
import { anime } from '../schemas/anime.js'
import { batchUpsert } from '../shared/batchUpsert.js'
import type {
  EpisodeProcessorResult,
  NewEpisode,
  NewMedia,
} from '../types/index.js'
import { MAX_PARAMS_PER_STATEMENT, chunk } from '../utils/chunk.js'
import { unique } from '../utils/deduplicate.js'
import { episode } from './../schemas/episode.js'
import { mediaRepository } from './media.js'

/**
 * Junta las entradas repetidas de un (anime, número) campo a campo: un valor
 * vacío no reemplaza a uno lleno; entre dos llenos gana el último.
 */
const mergeRepeated = (entries: NewEpisode[]): NewEpisode[] => {
  const byKey = new Map<string, NewEpisode>()
  for (const entry of entries) {
    const key = `${entry.animeId}:${entry.number}`
    const previous = byKey.get(key)
    const filled = Object.fromEntries(
      Object.entries(entry).filter(([, v]) => v !== '' && v != null)
    )
    byKey.set(key, previous ? { ...previous, ...filled } : entry)
  }
  return [...byKey.values()]
}

/** Par (anime, número) → id surrogate del episodio en la DB. */
const resolveEpisodeIds = async (
  pairs: { animeId: number; number: number }[]
): Promise<Map<string, number>> => {
  const ids = new Map<string, number>()
  const perChunk = Math.floor(MAX_PARAMS_PER_STATEMENT / 2)
  for (const batch of chunk(pairs, perChunk)) {
    const tuples = sql.join(
      batch.map((p) => sql`(${p.animeId}, ${p.number})`),
      sql`, `
    )
    const rows = await db.execute(sql`
      SELECT id, anime_id, number FROM episode
      WHERE (anime_id, number) IN (${tuples})
    `)
    for (const row of rows.rows as unknown as {
      id: number
      anime_id: number
      number: number
    }[]) {
      ids.set(`${row.anime_id}:${row.number}`, row.id)
    }
  }
  return ids
}

/** Rango emitido, estado y total por `anime.mal_id` (el `anime_id` de `episode`). */
const loadAiredRanges = async (
  animeIds: number[]
): Promise<Map<number, AnimeAiring>> => {
  const ranges = new Map<number, AnimeAiring>()
  for (const batch of chunk(animeIds, MAX_PARAMS_PER_STATEMENT)) {
    const rows = await db
      .select({
        malId: anime.malId,
        airedFrom: anime.airedFrom,
        airedTo: anime.airedTo,
        episodes: anime.episodes,
        status: anime.status,
      })
      .from(anime)
      .where(inArray(anime.malId, batch))
    for (const row of rows) ranges.set(row.malId, row)
  }
  return ranges
}

/**
 * Descarta las listas ajenas o de la temporada padre (ver
 * `kitsuListRejectionReason`) y los episodios sobrantes del resto (ver
 * `dropExtraEpisodes`). Las filas ya guardadas no se tocan. Con la lista
 * rechazada la tarea termina `completed` sin escribir: ani.zip rellena.
 */
const filterKitsuLists = async (
  results: EpisodeProcessorResult[]
): Promise<EpisodeProcessorResult[]> => {
  const animeIds = [
    ...new Set(results.flatMap((r) => r.episodes.map((e) => e.animeId))),
  ]
  if (animeIds.length === 0) return results
  const ranges = await loadAiredRanges(animeIds)
  const today = new Date()
  return results.flatMap((result) => {
    const animeId = result.episodes[0]?.animeId
    if (animeId === undefined) return [result]
    const airing = ranges.get(animeId)
    const reason = kitsuListRejectionReason(result.episodes, airing, today)
    if (reason) {
      console.warn(`anime ${animeId}: lista Kitsu rechazada, ${reason}`)
      return []
    }
    const kept = dropExtraEpisodes(
      result,
      airing?.episodes,
      hasConfirmedEnd(airing, today)
    )
    const dropped = result.episodes.length - kept.episodes.length
    if (dropped > 0)
      console.warn(
        `anime ${animeId}: ${dropped} episodios Kitsu descartados, kitsu:extra_episodes (total ${airing?.episodes})`
      )
    return [kept]
  })
}

export const animeEpisodesRepository = {
  async upsertAnimeEpisodesBatch(
    episodeEntries: NewEpisode[],
    database: Pick<typeof db, 'transaction'> = db
  ): Promise<number> {
    // Kitsu puede repetir un número y Postgres rechaza entero el statement que
    // toca dos veces la misma fila: caían las 80 tareas del lote.
    const rows = mergeRepeated(episodeEntries)
    try {
      // episode table has ~10 columns, use conservative batch size
      const batchSize = Math.floor(MAX_PARAMS_PER_STATEMENT / 10)
      const chunks = chunk(rows, batchSize)
      await database.transaction(async (tx) => {
        for (const batch of chunks) {
          // Refresh real: un airing estrena capítulos y Kitsu corrige títulos,
          // sinopsis y fechas. La identidad es `(anime_id, number)` — el `id`
          // surrogate es del destino y no se toca.
          await batchUpsert(episode, batch, 8, 'episode', tx, {
            update: true,
            conflictTarget: ['anime_id', 'number'],
            omitFromUpdate: ['id'],
            emptyAsMissing: true,
          })
        }
      })
      return rows.length
    } catch (e) {
      // Re-lanzar para que el manager marque la tarea `failed` y no
      // `completed`: devolver 0 en silencio equivale a perder episodios.
      console.error('Failed to upsert anime episodes batch:', e)
      throw e
    }
  },

  /**
   * Guarda las miniaturas: primero se asegura el episodio (por si el lote de
   * episodios viene vacío) y después se resuelve su `id` para escribir
   * `episode_media` con `media_type = 'thumbnail'`.
   */
  async saveEpisodeMedia(
    episodeMedia: { animeId: number; number: number; src: string }[]
  ): Promise<number> {
    const items = unique(
      episodeMedia,
      (m) => `${m.animeId}:${m.number}:${m.src}`
    )
    if (items.length === 0) return 0

    const ids = await resolveEpisodeIds(items)
    const media: NewMedia[] = items
      .map((item) => {
        const episodeId = ids.get(`${item.animeId}:${item.number}`)
        if (!episodeId) return null
        return {
          entityType: 'episode' as const,
          entityId: episodeId,
          mediaType: 'thumbnail',
          src: item.src,
          size: null,
        }
      })
      .filter((m): m is NonNullable<typeof m> => m !== null)

    return await mediaRepository.saveMedia(media, 'kitsu')
  },

  async saveAnimeEpisodes(
    animeEpisodeResults: EpisodeProcessorResult[]
  ): Promise<number> {
    const episodes: NewEpisode[] = []
    const episodeMedia: { animeId: number; number: number; src: string }[] = []
    const accepted = await filterKitsuLists(animeEpisodeResults)
    for (const result of accepted) {
      episodes.push(...result.episodes)
      if (result.episodeMedia) episodeMedia.push(...result.episodeMedia)
    }
    const saved = await this.upsertAnimeEpisodesBatch(episodes)
    // Las miniaturas dependen del `id` del episodio, que ya existe tras el
    // upsert; si algo falla aquí, la tarea se marca `failed` y se reintenta.
    const mediaSaved = await this.saveEpisodeMedia(episodeMedia)
    return saved + mediaSaved
  },
}
