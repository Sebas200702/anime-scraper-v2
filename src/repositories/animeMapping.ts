import { sql } from 'drizzle-orm'
import type {
  AnimeExternalIdsProcessorResult,
  NewAnimeExternalIds,
} from 'types/index.js'
import { db } from '../libs/db.js'
import { animeExternalIds } from '../schemas/animeExternal.js'
import { MAX_PARAMS_PER_STATEMENT, chunk } from '../utils/chunk.js'

/**
 * Siembra de `tvdb_id` por título: solo rellena huecos. Un id ya guardado
 * (resuelto por MAL id) jamás se pisa con una coincidencia por título.
 */
export const tvdbSeedUpsertQuery = (
  batch: { malId: number; tvdbId: number }[]
) => sql`
  INSERT INTO anime_external_ids (anime_id, tvdb_id, created_at, updated_at)
  SELECT v.anime_id, v.tvdb_id, now(), now()
  FROM (VALUES ${sql.join(
    batch.map((p) => sql`(${p.malId}::int, ${p.tvdbId}::int)`),
    sql`, `
  )}) AS v(anime_id, tvdb_id)
  ON CONFLICT (anime_id) DO UPDATE
  SET tvdb_id = COALESCE("anime_external_ids"."tvdb_id", excluded."tvdb_id"),
      updated_at = now()
`

export const animeMappingRepository = {
  async seedTvdbIdsBatch(
    batch: { malId: number; tvdbId: number }[]
  ): Promise<void> {
    if (batch.length === 0) return
    await db.execute(tvdbSeedUpsertQuery(batch))
  },

  async upsertAnimeExternalIdsBatch(
    animeExternalIdEntries: NewAnimeExternalIds[]
  ): Promise<number> {
    try {
      const batchSize = Math.floor(MAX_PARAMS_PER_STATEMENT / 3)
      const chunks = chunk(animeExternalIdEntries, batchSize)
      await db.transaction(async (tx) => {
        for (const batch of chunks) {
          // Merge, no `DO NOTHING`: la vía rápida trae ids curados de Kitsu y
          // debe rellenar `tvdb_id` de filas ya existentes. COALESCE conserva
          // lo ya resuelto y solo añade huecos.
          // SQL literal: drizzle cualificaría la columna interpolada y
          // `excluded."tabla"."col"` es inválido (`excluded."col"` no).
          await tx
            .insert(animeExternalIds)
            .values(batch)
            .onConflictDoUpdate({
              target: [animeExternalIds.animeId],
              set: {
                kitsuId: sql`COALESCE("anime_external_ids"."kitsu_id", excluded."kitsu_id")`,
                tvdbId: sql`COALESCE("anime_external_ids"."tvdb_id", excluded."tvdb_id")`,
                anilistId: sql`COALESCE("anime_external_ids"."anilist_id", excluded."anilist_id")`,
                updatedAt: sql`now()`,
              },
            })
        }
      })
      return animeExternalIdEntries.length
    } catch (e) {
      // Re-lanzar (ver `saveData`): un fallo de escritura no puede contar como
      // tarea completada.
      console.error('Failed to upsert anime external ids batch:', e)
      throw e
    }
  },
  async saveAnimeMapping(
    animeExternalIdResults: AnimeExternalIdsProcessorResult[]
  ): Promise<number> {
    const externalIds: NewAnimeExternalIds[] = []
    for (const result of animeExternalIdResults) {
      externalIds.push(result.animeExternalIds)
    }
    return await this.upsertAnimeExternalIdsBatch(externalIds)
  },
}
