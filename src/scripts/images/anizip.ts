/**
 * ani.zip artwork (`/mappings?mal_id=`): Poster/Banner/Fanart/Clearlogo ->
 * anime_media poster/banner/background/clearlogo. Anime with the most gaps
 * first. Never overwrites; already-stored URLs are skipped.
 *
 * Usage: bun src/scripts/images/anizip.ts [--dry] [--limit N]
 *        [--concurrency N] [--mal-id 1,2]
 * Every request goes through a proxy (one in flight per proxy, paced per IP
 * by the shared RateGate); it never falls back to a direct connection.
 */
import { sql } from 'drizzle-orm'
import { artworkGate } from '../../libs/artworkGate/index.js'
import { createAnizipClient } from '../../libs/images/anizip/client.js'
import { createDbWriter } from '../../libs/images/anizip/db-writer.js'
import { transportGet } from '../../libs/images/anizip/http.js'
import { createDefaultProxyPool } from '../../libs/images/anizip/pool.js'
import { runAnizip } from '../../libs/images/anizip/run.js'
import {
  createJsonStore,
  createProcessedSet,
} from '../../libs/images/anizip/state.js'

export interface AnizipArgs {
  dry: boolean
  /** Every anime (and every series / TMDB id), not only those with gaps. */
  all: boolean
  limit: number
  /** Workers; 0 = one per proxy (the pool size). */
  concurrency: number
  malIds: number[]
}

export const parseAnizipArgs = (argv: readonly string[]): AnizipArgs => {
  const args: AnizipArgs = {
    dry: false,
    all: false,
    limit: 500,
    concurrency: 0,
    malIds: [],
  }
  const int = (raw: string | undefined, flag: string, min: number) => {
    const n = Number(raw)
    if (!Number.isInteger(n) || n < min) throw new Error(`Invalid ${flag}`)
    return n
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dry') args.dry = true
    else if (arg === '--all') args.all = true
    else if (arg === '--limit') args.limit = int(argv[++i], arg, 1)
    else if (arg === '--concurrency') args.concurrency = int(argv[++i], arg, 1)
    else if (arg === '--mal-id')
      args.malIds = (argv[++i] ?? '')
        .split(',')
        .filter(Boolean)
        .map((v) => int(v, arg, 1))
    else throw new Error(`Unknown argument: ${arg}`)
  }
  return args
}

const COVERAGE_SQL = sql`SELECT
  count(*) FILTER (WHERE media_type = 'poster')::int AS poster,
  count(*) FILTER (WHERE media_type = 'banner')::int AS banner,
  count(*) FILTER (WHERE media_type = 'background')::int AS background,
  count(*) FILTER (WHERE media_type = 'clearlogo')::int AS clearlogo,
  count(DISTINCT anime_id) FILTER (WHERE media_type = 'banner')::int AS anime_with_banner,
  count(DISTINCT anime_id) FILTER (WHERE media_type = 'background')::int AS anime_with_background,
  count(DISTINCT anime_id) FILTER (WHERE media_type = 'clearlogo')::int AS anime_with_clearlogo
  FROM anime_media`

const main = async () => {
  const args = parseAnizipArgs(process.argv.slice(2))
  const { db, closeDb } = await import('../../libs/db.js')
  try {
    const store = createJsonStore()
    const processed = await createProcessedSet(store)
    let malIds = args.malIds
    if (malIds.length === 0) {
      // ani.zip only has artwork for series it maps to TVDB, so anime with a
      // known `tvdb_id` go first; inside each group the most gaps
      // (poster/banner/background/clearlogo), then popularity.
      const rows = await db.execute(sql`
        SELECT a.mal_id AS id FROM anime a
        LEFT JOIN anime_external_ids e ON e.anime_id = a.mal_id
        LEFT JOIN anime_media m ON m.anime_id = a.mal_id
          AND m.media_type IN ('poster', 'banner', 'background', 'clearlogo')
        GROUP BY a.mal_id, a.members, e.tvdb_id
        HAVING ${args.all} OR count(DISTINCT m.media_type) < 4
        ORDER BY (e.tvdb_id IS NOT NULL) DESC,
          4 - count(DISTINCT m.media_type) DESC,
          a.members DESC NULLS LAST, a.mal_id
        LIMIT ${args.limit * 3}`)
      malIds = (rows.rows as { id: number }[])
        .map((r) => Number(r.id))
        .filter((id) => !processed.has(String(id)))
        .slice(0, args.limit)
    }

    const before = (await db.execute(COVERAGE_SQL)).rows[0]
    const started = Date.now()
    // ani.zip publishes no limit: stay conservative per IP.
    const pool = await createDefaultProxyPool(transportGet, {
      perSecond: 2,
      perMinute: 90,
    })
    const client = createAnizipClient({ pool, store })
    await artworkGate.prime(malIds)
    let report: unknown
    try {
      report = await runAnizip(malIds, {
        client,
        writer: await createDbWriter(),
        processed,
        dry: args.dry,
        gate: artworkGate,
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
    console.log(args.dry ? 'DRY RUN (nothing written to the DB)' : 'RUN')
    console.log(JSON.stringify(report, null, 2))
    console.log(
      'client:',
      JSON.stringify(client.stats),
      'pool:',
      JSON.stringify(pool.stats)
    )
    const secs = (Date.now() - started) / 1000
    console.log(
      `measured ${((pool.stats.requests / secs) * 60).toFixed(0)} req/min with ${args.concurrency || pool.size()} workers over ${pool.size()} proxies`
    )
    console.log(`elapsed ${((Date.now() - started) / 1000).toFixed(1)}s`)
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
