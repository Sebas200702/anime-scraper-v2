/**
 * External ids (TheTVDB / TMDB) read from ani.zip mappings.
 *
 * ani.zip maps MAL ids to TheTVDB and TMDB ids. Our own matching
 * (`animeMapping`, `seedTvdbIds`) misses many popular anime (Jujutsu Kaisen
 * had no `tvdb_id`), and without one the TVDB artwork task never runs. Ids
 * are only filled where ours are NULL: a stored id is never overwritten.
 */
import type { AnizipPayload } from './parse.js'

export interface ExternalIds {
  tvdbId: number | null
  tmdbId: number | null
}

export interface FilledIds {
  tvdb: boolean
  tmdb: boolean
}

export interface IdsWriter {
  /** Fills the NULL ids of one anime; reports which ones were written. */
  fill(malId: number, ids: ExternalIds, dry: boolean): Promise<FilledIds>
}

const toId = (value: unknown): number | null => {
  const id = Number(value)
  return Number.isInteger(id) && id > 0 ? id : null
}

/**
 * Ids of a cached ani.zip answer, or `null` when it answers for another MAL id
 * or carries none.
 */
export const parseAnizipIds = (
  malId: number,
  payload: AnizipPayload
): ExternalIds | null => {
  if (Number(payload.mappings?.mal_id) !== malId) return null
  const ids = {
    tvdbId: toId(payload.mappings?.thetvdb_id),
    tmdbId: toId(payload.mappings?.themoviedb_id),
  }
  return ids.tvdbId || ids.tmdbId ? ids : null
}

/** Which ids are missing from `current` and present in `found`. */
export const idsToFill = (
  current: ExternalIds | undefined,
  found: ExternalIds
): FilledIds => ({
  tvdb: !current?.tvdbId && found.tvdbId !== null,
  tmdb: !current?.tmdbId && found.tmdbId !== null,
})

/** DB writer: NULL-only fill of `anime_external_ids`. */
export const createIdsWriter = async (): Promise<IdsWriter> => {
  const { db } = await import('../../db.js')
  const { sql } = await import('drizzle-orm')
  return {
    async fill(malId, ids, dry) {
      const rows = (
        await db.execute(sql`SELECT tvdb_id, tmdb_id FROM anime_external_ids
          WHERE anime_id = ${malId}`)
      ).rows as { tvdb_id: number | null; tmdb_id: number | null }[]
      const current = rows[0]
        ? { tvdbId: rows[0].tvdb_id, tmdbId: rows[0].tmdb_id }
        : undefined
      const fill = idsToFill(current, ids)
      if (dry || (!fill.tvdb && !fill.tmdb)) return fill
      const tvdb = fill.tvdb ? ids.tvdbId : null
      const tmdb = fill.tmdb ? ids.tmdbId : null
      await db.execute(sql`INSERT INTO anime_external_ids
          (anime_id, tvdb_id, tmdb_id, created_at, updated_at)
        VALUES (${malId}, ${tvdb}, ${tmdb}, now(), now())
        ON CONFLICT (anime_id) DO UPDATE SET
          tvdb_id = COALESCE(anime_external_ids.tvdb_id, EXCLUDED.tvdb_id),
          tmdb_id = COALESCE(anime_external_ids.tmdb_id, EXCLUDED.tmdb_id),
          updated_at = now()`)
      return fill
    },
  }
}
