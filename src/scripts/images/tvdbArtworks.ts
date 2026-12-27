/**
 * TheTVDB logos / backgrounds / clear art for every anime sharing a series.
 *
 * Usage: bun src/scripts/images/tvdbArtworks.ts [--dry] [--all | --gaps]
 *   [--own-only] [--mal-id 1,2 | --ids-file f] [--limit N] [--concurrency N]
 *   [--out offered.json] [--overlay ids.json]
 *
 * `--gaps` fills every media type an anime lacks, capped. A movie that only
 * shares a franchise series takes the types it has none of and no poster;
 * `--own-only` leaves it out, so run that pass (on every provider) first.
 * Without `--limit` every target is handled.
 *
 * `--all` refreshes every series and offers all of its artwork (every media
 * type, no caps) to each anime mapped to it; rows already stored are skipped.
 *
 * Targets TVDB series with at least one mapped anime missing a clear logo, a
 * background or clear art, most-watched first; each series is fetched once
 * (TVDB API key, no proxies) and fills the gaps of every anime mapped to it
 * (capped per type, see `SHARED_TYPE_CAPS`). Resumable:
 * series handled by a real run are skipped (`.cache/images/tvdb`).
 */
import { writeFile } from 'node:fs/promises'
import { sql } from 'drizzle-orm'
import { artworkGate } from '../../libs/artworkGate/index.js'
import { splitByOwner } from '../../libs/artworkGate/split.js'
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
import { parseRefillArgs } from '../../libs/images/artworkRefill/args.js'
import { retry429 } from '../../libs/images/artworkRefill/backoff.js'
import { externalIds, onlyIds } from '../../libs/images/artworkRefill/idsSql.js'
import { tvdbResumeKey } from '../../libs/images/artworkRefill/resumeKeys.js'
import {
  ALL_MEDIA_TYPES,
  GAP_CAPS,
  SHARED_TYPE_CAPS,
  type SharedSeries,
  TVDB_SOURCE,
  artworksForSeries,
} from '../../libs/images/tvdb/shared.js'
import { fetchTvdbExtended } from '../../services/tvdbSeriesArtworks.js'

const main = async () => {
  const args = parseRefillArgs(process.argv.slice(2))
  const { db, closeDb } = await import('../../libs/db.js')
  try {
    const processed = await createProcessedSet(
      createJsonStore(
        `.cache/images/tvdb${args.all ? '-all' : args.gaps ? '-gaps' : ''}`
      )
    )
    const wanted =
      args.all || args.gaps ? ALL_MEDIA_TYPES : Object.keys(SHARED_TYPE_CAPS)
    const list = (values: readonly string[]) =>
      sql.raw(values.map((type) => `'${type}'`).join(', '))
    const types = list(wanted)
    const caps = args.all ? null : args.gaps ? GAP_CAPS : SHARED_TYPE_CAPS
    const rows = await db.execute(sql`
      WITH gaps AS (
        SELECT e.tvdb_id, e.anime_id, a.type, a.members,
          ARRAY(SELECT t FROM unnest(ARRAY[${types}]) t
            WHERE ${args.all} OR NOT EXISTS (SELECT 1 FROM anime_media m
              WHERE m.anime_id = e.anime_id AND m.media_type = t)) AS missing,
          ARRAY(SELECT t FROM unnest(ARRAY[${list(ALL_MEDIA_TYPES)}]) t
            WHERE NOT EXISTS (SELECT 1 FROM anime_media m
              WHERE m.anime_id = e.anime_id AND m.media_type = t)) AS lacking
        FROM ${externalIds(args.overlay)} e
        JOIN anime a ON a.mal_id = e.anime_id
        WHERE e.tvdb_id IS NOT NULL AND ${onlyIds('e.anime_id', args.malIds)}
      )
      SELECT tvdb_id AS "tvdbId",
        CASE WHEN type = 'Movie' THEN 'Movie' END AS type,
        json_object_agg(anime_id, missing)
          FILTER (WHERE cardinality(missing) > 0) AS missing,
        json_object_agg(anime_id, lacking) AS lacking
      FROM gaps GROUP BY tvdb_id, 2
      HAVING bool_or(cardinality(missing) > 0)
      ORDER BY max(members) DESC NULLS LAST, tvdb_id`)
    const targets = (rows.rows as unknown as SharedSeries[])
      .filter((series) => !processed.has(tvdbResumeKey(series, args.ownOnly)))
      .slice(0, args.limit)
    await artworkGate.prime(
      targets.flatMap((series) => Object.keys(series.missing).map(Number))
    )

    const writer = await createDbWriter()
    const total = emptyInsertReport()
    const report = {
      targets: targets.length,
      fetched: 0,
      rejected: 0,
      failed: 0,
    }
    const started = Date.now()
    const queue = [...targets]
    const offered: unknown[] = []

    const worker = async () => {
      for (;;) {
        const series = queue.shift()
        if (!series) return
        try {
          const { groups, rejected } = await splitByOwner(
            series,
            artworkGate,
            args.ownOnly
          )
          report.rejected += rejected
          for (const group of groups) {
            const raw = await retry429(() =>
              fetchTvdbExtended(
                group.tvdbId,
                group.type === 'Movie' ? 'movie' : 'series'
              )
            )
            report.fetched++
            const items = artworksForSeries(raw, group, caps)
            offered.push(...items)
            addReport(
              total,
              await insertFresh(items, TVDB_SOURCE, writer, args.dry)
            )
          }
          // A rejected anime is checked again on the next run.
          if (!args.dry && rejected === 0)
            processed.add(tvdbResumeKey(series, args.ownOnly))
          if (!args.dry && report.fetched % 100 === 0) await processed.save()
        } catch (error) {
          report.failed++
          console.warn(
            `tvdb ${series.tvdbId}: ${error instanceof Error ? error.message : error}`
          )
        }
      }
    }
    await Promise.all(Array.from({ length: args.concurrency || 2 }, worker))
    if (!args.dry) await processed.save()
    if (args.out) await writeFile(args.out, JSON.stringify(offered))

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
