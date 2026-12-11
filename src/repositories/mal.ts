import { eq, inArray } from 'drizzle-orm'
import { db } from '../libs/db.js'
import { parseMalDate } from '../libs/mal/dates.js'
import { anime } from '../schemas/anime.js'
import {
  animeDemographic,
  animeGenre,
  animeProducer,
  animeTheme,
} from '../schemas/animeRelations.js'
import { demographic, genre, theme } from '../schemas/animeTaxonomy.js'
import { producer } from '../schemas/producer.js'
import { batchUpsert } from '../shared/batchUpsert.js'
import type {
  AnimeMalDetailsProcessorResult,
  ScrapingTask,
} from '../types/index.js'
import { MAX_PARAMS_PER_STATEMENT, chunk } from '../utils/chunk.js'
import { unique } from '../utils/deduplicate.js'
import {
  type MinimalAnimeRow,
  insertUnknownAnimeSql,
  minimalAnimeRows,
} from './mal/discoverySql.js'
import { mediaRepository } from './media.js'

/**
 * Escribe lo que **solo MAL** tiene bien: stats y descriptivos de `anime` +
 * junctions de taxonomía y compañías con ids MAL nativos.
 *
 * Reglas: los null nunca se escriben (patch disperso, `COALESCE` en el upsert
 * de taxonomía) y las junctions son idempotentes (`onConflictDoNothing`).
 */
const patchFrom = (
  stats: NonNullable<AnimeMalDetailsProcessorResult['animeStats']>
): Record<string, unknown> => {
  const cols: Record<string, unknown> = {}
  const set = <K extends keyof typeof stats>(key: K, column: string) => {
    if (stats[key] !== undefined) cols[column] = stats[key]
  }
  set('titleEnglish', 'titleEnglish')
  set('titleJapanese', 'titleJapanese')
  set('type', 'type')
  set('status', 'status')
  set('episodes', 'episodes')
  set('score', 'score')
  set('scoredBy', 'scoredBy')
  set('popularityRank', 'popularityRank')
  set('rating', 'rating')
  set('year', 'year')
  set('season', 'season')
  set('synopsis', 'synopsis')
  set('background', 'background')
  set('source', 'source')
  set('duration', 'duration')
  set('rank', 'rank')
  set('members', 'members')
  set('broadcastDay', 'broadcastDay')
  set('broadcastTime', 'broadcastTime')
  set('broadcastTimezone', 'broadcastTimezone')
  // Fechas parciales de MAL: inicio = primer día, fin = último (ver dates.ts).
  const airedFrom = parseMalDate(stats.airedFrom, 'start')
  const airedTo = parseMalDate(stats.airedTo, 'end')
  if (airedFrom) cols.airedFrom = airedFrom
  if (airedTo) cols.airedTo = airedTo
  return cols
}

export const malRepository = {
  async saveAnimeMalDetails(
    results: AnimeMalDetailsProcessorResult[],
    _task?: ScrapingTask
  ): Promise<number> {
    const genres = results.flatMap((r) => r.genres)
    const demographics = results.flatMap((r) => r.demographics)
    const themes = results.flatMap((r) => r.themes)
    const producers = results.flatMap((r) => r.producers)
    const animeGenres = results.flatMap((r) => r.animeGenres)
    const animeDemographics = results.flatMap((r) => r.animeDemographics)
    const animeThemes = results.flatMap((r) => r.animeThemes)
    const animeProducers = results.flatMap((r) => r.animeProducers)

    let patched = 0
    for (const result of results) {
      if (!result.animeStats) continue
      const cols = patchFrom(result.animeStats)
      if (Object.keys(cols).length === 0) continue
      await db
        .update(anime)
        .set(cols)
        .where(eq(anime.malId, result.animeStats.malId))
      patched++
    }

    // Taxonomía: upsert de la fila (nombre) y junction idempotente.
    await Promise.all([
      batchUpsert(
        genre,
        unique(genres, (g) => g.malId),
        2,
        'genre'
      ),
      batchUpsert(
        demographic,
        unique(demographics, (d) => d.malId),
        2,
        'demographic'
      ),
      batchUpsert(
        theme,
        unique(themes, (t) => t.malId),
        2,
        'theme'
      ),
      batchUpsert(
        producer,
        unique(producers, (p) => p.malId),
        1,
        'producer'
      ),
    ])

    // Poster de MAL (variante de menor prioridad).
    const animeMedia = results.flatMap((r) => r.animeMedia ?? [])
    const uAnimeMedia = unique(animeMedia, (m) => `${m.entityId}:${m.src}`)
    const mediaSaved = await mediaRepository.saveMedia(uAnimeMedia, 'mal')

    const uGenres = unique(animeGenres, (g) => `${g.animeId}:${g.genreId}`)
    const uDemo = unique(
      animeDemographics,
      (d) => `${d.animeId}:${d.demographicId}`
    )
    const uThemes = unique(animeThemes, (t) => `${t.animeId}:${t.themeId}`)
    const uProducers = unique(
      animeProducers,
      (p) => `${p.animeId}:${p.producerId}:${p.role}`
    )

    await Promise.all([
      batchUpsert(animeGenre, uGenres, 2, 'anime-genre'),
      batchUpsert(animeDemographic, uDemo, 2, 'anime-demographic'),
      batchUpsert(animeTheme, uThemes, 2, 'anime-theme'),
      // La junction tiene `role` en la PK: el upsert no la colapsa.
      // `values([])` lanza en drizzle: un lote sin studios no debe romper.
      uProducers.length > 0
        ? db.insert(animeProducer).values(uProducers).onConflictDoNothing()
        : undefined,
    ])

    return (
      patched +
      mediaSaved +
      uGenres.length +
      uDemo.length +
      uThemes.length +
      uProducers.length
    )
  },

  /**
   * Guarda una tanda de ranking (cientos de anime por request). Reusa el guardado
   * por-anime: parche disperso + junctions idempotentes.
   *
   * El ranking de MAL incluye anime que **no** están en nuestro catálogo (la
   * lista se mueve más rápido que el seed): sus junctions romperían la FK de
   * `anime_*` y tumbarían el lote entero (fue lo que dejó a One Piece sin
   * géneros). Los que traen título se insertan antes como fila mínima (S1);
   * el resto se filtra contra `anime` antes de escribir.
   */
  async saveMalRanking(
    results: { results?: AnimeMalDetailsProcessorResult[] }[]
  ): Promise<number> {
    const flat = results.flatMap((r) => r.results ?? [])
    // S1: los ids que MAL lista y el catálogo no tiene entran como fila mínima
    // (sin pisar nada existente) y luego reciben el parche como el resto. El
    // conteo sale solo del parche: cada nodo suma una vez, insertado o no.
    await insertUnknownAnime(minimalAnimeRows(flat))
    const ids = flat.map((r) => r.animeStats?.malId).filter((id) => !!id)
    const known = new Set<number>()
    for (const batch of chunk(
      [...new Set(ids as number[])],
      MAX_PARAMS_PER_STATEMENT
    )) {
      const rows = await db
        .select({ malId: anime.malId })
        .from(anime)
        .where(inArray(anime.malId, batch))
      for (const row of rows) known.add(row.malId)
    }
    const filtered = flat.filter(
      (r) => !r.animeStats?.malId || known.has(r.animeStats.malId)
    )
    return this.saveAnimeMalDetails(filtered)
  },
}

/** 7 parámetros por fila: lotes muy por debajo del límite de Postgres. */
const insertUnknownAnime = async (rows: MinimalAnimeRow[]): Promise<number> => {
  let inserted = 0
  for (const batch of chunk(rows, 1_000)) {
    const result = await db.execute(insertUnknownAnimeSql(batch))
    inserted += result.rowCount ?? 0
  }
  return inserted
}
