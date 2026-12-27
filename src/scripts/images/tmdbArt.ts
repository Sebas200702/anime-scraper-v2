/**
 * TMDB clear logos, backdrops and posters for anime missing them.
 *
 * Usage: bun src/scripts/images/tmdbArt.ts [--dry] [--all | --gaps]
 *   [--own-only] [--mal-id 1,2 | --ids-file f] [--limit N] [--concurrency N]
 *   [--out offered.json] [--overlay ids.json]
 *
 * A movie that only shares a franchise series takes the types it has none of
 * and no poster; `--own-only` leaves it out. `--gaps` is the default filter
 * (missing types, capped) under its own resume cache.
 *
 * `--all` refreshes every anime with a `tmdb_id` and keeps every English,
 * Japanese and language-less image (no caps); rows already stored are skipped.
 *
 * Targets anime with a `tmdb_id` (see anizipIds.ts) and no clear logo or no
 * background, most members first. TMDB is keyed (`TMDB_API_KEY`), so no
 * proxies. Resumable through `.cache/images/tmdb`.
 */
import { writeFile } from 'node:fs/promises'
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
import { parseRefillArgs } from '../../libs/images/artworkRefill/args.js'
import { fetchBackoff } from '../../libs/images/artworkRefill/backoff.js'
import { typesFor } from '../../libs/images/artworkRefill/borrowed.js'
import { externalIds, onlyIds } from '../../libs/images/artworkRefill/idsSql.js'
import { tmdbResumeKey } from '../../libs/images/artworkRefill/resumeKeys.js'
import {
  TMDB_ART_SOURCE,
  type TmdbArtPayload,
  tmdbArtItems,
} from '../../libs/images/tmdb/art.js'
import { TMDB_BASE, tmdbApiKey } from '../../services/tmdb.js'

interface Target {
  animeId: number
  tmdbId: number
  type: string | null
  missing: string[]
  lacking: string[]
}

/** `/images` of the id in the kind the identity gate confirmed. */
const fetchImages = async (
  tmdbId: number,
  kind: string
): Promise<TmdbArtPayload | null> => {
  const res = await fetchBackoff(
    `${TMDB_BASE}/${kind}/${tmdbId}/images?api_key=${encodeURIComponent(tmdbApiKey())}&include_image_language=en,ja,null`,
    {}
  )
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`TMDB ${kind}/${tmdbId}: HTTP ${res.status}`)
  return (await res.json()) as TmdbArtPayload
}

const main = async () => {
  const args = parseRefillArgs(process.argv.slice(2))
  if (!tmdbApiKey()) throw new Error('TMDB_API_KEY is not set')
  const { db, closeDb } = await import('../../libs/db.js')
  try {
    const processed = await createProcessedSet(
      createJsonStore(
        `.cache/images/tmdb${args.all ? '-all' : args.gaps ? '-gaps' : ''}`
      )
    )
    const types = sql.raw("ARRAY['clearlogo', 'background', 'poster']")
    const lacking = sql`ARRAY(SELECT t FROM unnest(${types}) t
      WHERE NOT EXISTS (SELECT 1 FROM anime_media m
        WHERE m.anime_id = e.anime_id AND m.media_type = t))`
    const rows = await db.execute(sql`
      SELECT * FROM (
        SELECT e.anime_id AS "animeId", e.tmdb_id AS "tmdbId", a.members,
          a.type, ${lacking} AS lacking,
          ${args.all ? types : lacking} AS missing
        FROM ${externalIds(args.overlay)} e
        JOIN anime a ON a.mal_id = e.anime_id
        WHERE e.tmdb_id IS NOT NULL AND ${onlyIds('e.anime_id', args.malIds)}
      ) t WHERE cardinality(missing) > 0
      ORDER BY members DESC NULLS LAST, "animeId"`)
    const targets = (rows.rows as unknown as Target[])
      .filter((target) => !processed.has(tmdbResumeKey(target, args.ownOnly)))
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
    const offered: unknown[] = []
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
          const missing = typesFor(
            {
              animeType: target.type,
              kind: owner.kind,
              verdict: owner.verdict,
            },
            target.missing,
            target.lacking,
            args.ownOnly
          )
          if (missing.length === 0) continue
          const payload = await fetchImages(target.tmdbId, owner.kind)
          if (payload) {
            report.fetched++
            const items = tmdbArtItems(
              target.animeId,
              payload,
              missing,
              !args.all
            )
            offered.push(...items)
            addReport(
              total,
              await insertFresh(items, TMDB_ART_SOURCE, writer, args.dry)
            )
          } else report.notFound++
          if (!args.dry) {
            processed.add(tmdbResumeKey(target, args.ownOnly))
            if (report.fetched % 100 === 0) await processed.save()
          }
        } catch (error) {
          report.failed++
          console.warn(error instanceof Error ? error.message : error)
        }
      }
    }
    await Promise.all(Array.from({ length: args.concurrency || 4 }, worker))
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
