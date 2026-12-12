/**
 * TheTVDB logos / backgrounds / clear art for every anime sharing a series.
 *
 * Usage: bun src/scripts/images/tvdbArtworks.ts [--dry] [--limit N]
 *   [--concurrency N]
 *
 * Targets TVDB series with at least one mapped anime missing a clear logo, a
 * background or clear art, most-watched first; each series is fetched once
 * (TVDB API key, no proxies) and fills the gaps of every anime mapped to it
 * (capped per type, see `SHARED_TYPE_CAPS`). Resumable:
 * series handled by a real run are skipped (`.cache/images/tvdb`).
 */
import { sql } from 'drizzle-orm'
import { createDbWriter } from '../../libs/images/anizip/db-writer.js'
import {
  addReport,
  emptyInsertReport,
  insertFresh,
} from '../../libs/images/anizip/media.js'
import {
  createJsonStore,
  createProcessedSet,
} from '../../libs/images/anizip/state.js'
import {
  SHARED_TYPE_CAPS,
  type SharedSeries,
  TVDB_SOURCE,
  artworksForSeries,
} from '../../libs/images/tvdb/shared.js'
import { fetchTvdbSeriesArtworks } from '../../services/tvdbSeriesArtworks.js'
import type { ScrapingTask } from '../../types/index.js'
import { parseAnizipArgs } from './anizip.js'

const main = async () => {
  const args = parseAnizipArgs(process.argv.slice(2))
  const { db, closeDb } = await import('../../libs/db.js')
  try {
    const processed = await createProcessedSet(
      createJsonStore('.cache/images/tvdb')
    )
    const types = sql.raw(
      Object.keys(SHARED_TYPE_CAPS)
        .map((type) => `'${type}'`)
        .join(', ')
    )
    const rows = await db.execute(sql`
      WITH gaps AS (
        SELECT e.tvdb_id, e.anime_id, a.type, a.members,
          ARRAY(SELECT t FROM unnest(ARRAY[${types}]) t
            WHERE NOT EXISTS (SELECT 1 FROM anime_media m
              WHERE m.anime_id = e.anime_id AND m.media_type = t)) AS missing
        FROM anime_external_ids e JOIN anime a ON a.mal_id = e.anime_id
        WHERE e.tvdb_id IS NOT NULL
      )
      SELECT tvdb_id AS "tvdbId",
        CASE WHEN bool_and(type = 'Movie') THEN 'Movie' END AS type,
        json_object_agg(anime_id, missing)
          FILTER (WHERE cardinality(missing) > 0) AS missing
      FROM gaps GROUP BY tvdb_id
      HAVING bool_or(cardinality(missing) > 0)
      ORDER BY max(members) DESC NULLS LAST, tvdb_id`)
    const targets = (rows.rows as unknown as SharedSeries[])
      .filter((series) => !processed.has(String(series.tvdbId)))
      .slice(0, args.limit)

    const writer = await createDbWriter()
    const total = emptyInsertReport()
    const report = { targets: targets.length, fetched: 0, failed: 0 }
    const started = Date.now()
    const queue = [...targets]

    const worker = async () => {
      for (;;) {
        const series = queue.shift()
        if (!series) return
        try {
          const raw = await fetchTvdbSeriesArtworks(
            {
              payload: { tvdb_id: series.tvdbId, type: series.type },
            } as unknown as ScrapingTask,
            undefined as never
          )
          report.fetched++
          const items = artworksForSeries(raw, series)
          addReport(
            total,
            await insertFresh(items, TVDB_SOURCE, writer, args.dry)
          )
          if (!args.dry) processed.add(String(series.tvdbId))
        } catch (error) {
          report.failed++
          console.warn(
            `tvdb ${series.tvdbId}: ${error instanceof Error ? error.message : error}`
          )
        }
      }
    }
    await Promise.all(Array.from({ length: args.concurrency || 4 }, worker))
    if (!args.dry) await processed.save()

    console.log(args.dry ? 'DRY RUN (nothing written to the DB)' : 'RUN')
    console.log(JSON.stringify({ ...report, ...total }, null, 2))
    console.log(`elapsed ${((Date.now() - started) / 1000).toFixed(1)}s`)
  } finally {
    await closeDb()
  }
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
