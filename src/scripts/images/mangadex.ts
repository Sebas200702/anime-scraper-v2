/**
 * MangaDex covers for `manga_media` (cover): finds the manga by title, accepts
 * it only if its `links.mal` equals our MAL id, then stores the main cover plus
 * volume covers (.512.jpg), capped at 5 per manga.
 *
 * Usage: bun src/scripts/images/mangadex.ts [--dry] [--limit N]
 *        [--mode missing|alternatives] [--concurrency N]
 *   missing       (default) manga with no cover at all
 *   alternatives  manga that already have a cover but no MangaDex row
 * Every request goes through a proxy (one in flight per proxy, 4 req/s per IP
 * under MangaDex's 5/s); it never falls back to a direct connection.
 */
import { sql } from 'drizzle-orm'
import { createMangadexClient } from '../../libs/images/mangadex/client.js'
import { transportGet } from '../../libs/images/mangadex/http.js'
import { createDbMangaWriter } from '../../libs/images/mangadex/media.js'
import { createDefaultProxyPool } from '../../libs/images/mangadex/pool.js'
import { runMangadex } from '../../libs/images/mangadex/run.js'
import {
  createJsonStore,
  createProcessedSet,
} from '../../libs/images/mangadex/state.js'

export interface MangadexArgs {
  dry: boolean
  limit: number
  mode: 'missing' | 'alternatives'
  concurrency: number
}

export const parseMangadexArgs = (argv: readonly string[]): MangadexArgs => {
  const args: MangadexArgs = {
    dry: false,
    limit: 500,
    mode: 'missing',
    concurrency: 0,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dry') args.dry = true
    else if (arg === '--limit' || arg === '--concurrency') {
      const n = Number(argv[++i])
      if (!Number.isInteger(n) || n < 1) throw new Error(`Invalid ${arg}`)
      if (arg === '--limit') args.limit = n
      else args.concurrency = n
    } else if (arg === '--mode') {
      const mode = argv[++i]
      if (mode !== 'missing' && mode !== 'alternatives')
        throw new Error('Invalid --mode')
      args.mode = mode
    } else throw new Error(`Unknown argument: ${arg}`)
  }
  return args
}

const COVERAGE_SQL = sql`SELECT
  count(*) FILTER (WHERE media_type = 'cover')::int AS cover_rows,
  count(*) FILTER (WHERE media_type = 'cover' AND source = 'mangadex')::int AS mangadex_rows,
  (SELECT count(*) FROM manga m WHERE NOT EXISTS (SELECT 1 FROM manga_media x
     WHERE x.manga_id = m.mal_id AND x.media_type = 'cover'))::int AS manga_without_cover
  FROM manga_media`

const main = async () => {
  const args = parseMangadexArgs(process.argv.slice(2))
  const { db, closeDb } = await import('../../libs/db.js')
  try {
    const store = createJsonStore()
    const processed = await createProcessedSet(store)
    const hasCover = args.mode === 'missing' ? sql`NOT EXISTS` : sql`EXISTS`
    const rows = await db.execute(sql`
      SELECT m.mal_id AS id, m.title, m.title_english, m.title_japanese
      FROM manga m
      WHERE ${hasCover} (SELECT 1 FROM manga_media x
          WHERE x.manga_id = m.mal_id AND x.media_type = 'cover')
        ${args.mode === 'alternatives' ? sql`AND NOT EXISTS (SELECT 1 FROM manga_media y WHERE y.manga_id = m.mal_id AND y.source = 'mangadex')` : sql``}
      ORDER BY m.members DESC NULLS LAST, m.mal_id
      LIMIT ${args.limit * 3}`)
    const targets = (
      rows.rows as {
        id: number
        title: string
        title_english: string | null
        title_japanese: string | null
      }[]
    )
      .filter((r) => !processed.has(`${args.mode}:${r.id}`))
      .slice(0, args.limit)
      .map((r) => ({
        malId: Number(r.id),
        titles: [r.title, r.title_english, r.title_japanese].filter(
          (t): t is string => Boolean(t)
        ),
      }))
    // The processed set is keyed by mode so a `missing` pass never hides a
    // manga from the later `alternatives` pass.
    const modeProcessed = {
      ...processed,
      has: (k: string) => processed.has(`${args.mode}:${k}`),
      add: (k: string) => processed.add(`${args.mode}:${k}`),
    }

    const before = (await db.execute(COVERAGE_SQL)).rows[0]
    const started = Date.now()
    const pool = await createDefaultProxyPool(transportGet, {
      perSecond: 4,
      perMinute: 240,
    })
    const client = createMangadexClient({ pool, store })
    let report: unknown
    try {
      report = await runMangadex(targets, {
        client,
        writer: await createDbMangaWriter(),
        processed: modeProcessed,
        dry: args.dry,
        concurrency: args.concurrency || pool.size(),
      })
    } catch (error) {
      console.error(
        `STOPPED: ${error instanceof Error ? error.message : error}`
      )
      report = (error as { report?: unknown }).report
      process.exitCode = 1
    }
    const after = (await db.execute(COVERAGE_SQL)).rows[0]
    const secs = (Date.now() - started) / 1000
    console.log(args.dry ? 'DRY RUN (nothing written to the DB)' : 'RUN')
    console.log(JSON.stringify(report, null, 2))
    console.log(
      'client:',
      JSON.stringify(client.stats),
      'pool:',
      JSON.stringify(pool.stats)
    )
    console.log(
      `measured ${((pool.stats.requests / secs) * 60).toFixed(0)} req/min over ${pool.size()} proxies; elapsed ${secs.toFixed(1)}s`
    )
    console.log('coverage before:', JSON.stringify(before))
    console.log('coverage after: ', JSON.stringify(after))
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
