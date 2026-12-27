/** `anime_external_ids`, completed in dry runs with the ids not yet stored. */
import { sql } from 'drizzle-orm'
import type { RefillArgs } from './args.js'

/** Rows `(anime_id, tvdb_id, tmdb_id)`, one per anime. */
export const externalIds = (overlay: RefillArgs['overlay']) => sql`(
  SELECT a.mal_id AS anime_id,
    coalesce(e.tvdb_id, o."tvdbId") AS tvdb_id,
    coalesce(e.tmdb_id, o."tmdbId") AS tmdb_id
  FROM anime a
  LEFT JOIN anime_external_ids e ON e.anime_id = a.mal_id
  LEFT JOIN jsonb_to_recordset(${JSON.stringify(overlay)}::jsonb)
    AS o("malId" int, "tvdbId" int, "tmdbId" int) ON o."malId" = a.mal_id)`

/** `TRUE`, or the anime of `--mal-id` / `--ids-file`. */
export const onlyIds = (column: string, malIds: readonly number[]) =>
  malIds.length === 0
    ? sql`TRUE`
    : sql`${sql.raw(column)} IN (${sql.raw(malIds.join(', '))})`
