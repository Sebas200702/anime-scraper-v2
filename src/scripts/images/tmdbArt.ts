/**
 * TMDB clear logos, backdrops and posters for anime missing them.
 *
 * Usage: bun src/scripts/images/tmdbArt.ts [--dry] [--all] [--limit N]
 *   [--concurrency N] [--mal-id 1,2]
 *
 * `--all` refreshes every anime with a `tmdb_id` and keeps every English,
 * Japanese and language-less image (no caps); rows already stored are skipped.
 *
 * Targets anime with a `tmdb_id` (see anizipIds.ts) and no clear logo or no
 * background, most members first. TMDB is keyed (`TMDB_API_KEY`), so no
 * proxies. Resumable through `.cache/images/tmdb`.
 */
import { sql } from 'drizzle-orm'
import { artworkGate } from '../../libs/artworkGate/index.js'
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
  TMDB_ART_SOURCE,
  type TmdbArtPayload,
  tmdbArtItems,
} from '../../libs/images/tmdb/art.js'
import { TMDB_BASE, tmdbApiKey } from '../../services/tmdb.js'
import { parseAnizipArgs } from './anizip.js'

interface Target {
  animeId: number
  tmdbId: number
  missing: string[]
}

/** `/images` of the id in the kind the identity gate confirmed. */
const fetchImages = async (
  tmdbId: number,
  kind: string
): Promise<TmdbArtPayload | null> => {
  const res = await fetch(
    `${TMDB_BASE}/${kind}/${tmdbId}/images?api_key=${encodeURIComponent(tmdbApiKey())}&include_image_language=en,ja,null`,
    { signal: AbortSignal.timeout(15_000) }
  )
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`TMDB ${kind}/${tmdbId}: HTTP ${res.status}`)
  return (await res.json()) as TmdbArtPayload
}

const main = async () => {
  const args = parseAnizipArgs(process.argv.slice(2))
  if (!tmdbApiKey()) throw new Error('TMDB_API_KEY is not set')
  const { db, closeDb } = await import('../../libs/db.js')
  try {
    const processed = await createProcessedSet(
      createJsonStore(
        args.all ? '.cache/images/tmdb-all' : '.cache/images/tmdb'
      )
    )
    const only = args.malIds.length > 0
    const ids = sql.raw(args.malIds.join(', ') || 'NULL')
    const rows = await db.execute(sql`
      SELECT * FROM (
        SELECT e.anime_id AS "animeId", e.tmdb_id AS "tmdbId", a.members,
          ARRAY(SELECT t FROM unnest(ARRAY['clearlogo', 'background', 'poster']) t
            WHERE ${args.all} OR NOT EXISTS (SELECT 1 FROM anime_media m
              WHERE m.anime_id = e.anime_id AND m.media_type = t)) AS missing
        FROM anime_external_ids e JOIN anime a ON a.mal_id = e.anime_id
        WHERE e.tmdb_id IS NOT NULL
          AND (${only ? sql`e.anime_id IN (${ids})` : sql`TRUE`})
      ) t WHERE cardinality(missing) > 0
      ORDER BY members DESC NULLS LAST, "animeId"`)
    const targets = (rows.rows as unknown as Target[])
      .filter((target) => only || !processed.has(String(target.animeId)))
      .slice(0, args.limit)
    await artworkGate.prime(targets.map((target) => target.animeId))

    const writer = await createDbWriter()
    const total = emptyInsertReport()
    const report = {
      targets: targets.length,
      fetched: 0,
      notFound: 0,
      rejected: 0,
      failed: 0,
    }
    const started = Date.now()
    const queue = [...targets]
    const worker = async () => {
      for (;;) {
        const target = queue.shift()
        if (!target) return
        try {
          const owner = await artworkGate.resolve(
            target.animeId,
            'tmdb',
            target.tmdbId
          )
          if (!owner.ok) {
            // Not marked as processed: checked again on the next run.
            report.rejected++
            continue
          }
          const payload = await fetchImages(target.tmdbId, owner.kind)
          if (payload) {
            report.fetched++
            const items = tmdbArtItems(
              target.animeId,
              payload,
              target.missing,
              !args.all
            )
            addReport(
              total,
              await insertFresh(items, TMDB_ART_SOURCE, writer, args.dry)
            )
          } else report.notFound++
          if (!args.dry) processed.add(String(target.animeId))
        } catch (error) {
          report.failed++
          console.warn(error instanceof Error ? error.message : error)
        }
      }
    }
    await Promise.all(Array.from({ length: args.concurrency || 8 }, worker))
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
