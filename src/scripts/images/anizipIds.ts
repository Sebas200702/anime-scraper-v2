/**
 * Fills missing `tvdb_id` / `tmdb_id` from ani.zip mappings (NULL-only).
 *
 * Usage: bun src/scripts/images/anizipIds.ts [--dry] [--limit N]
 *   [--concurrency N] [--mal-id 1,2]
 *
 * Targets anime missing either id, most members first. Every request goes
 * through the proxy pool (`proxies.json`), paced like the image run. Run the
 * TVDB and TMDB artwork scripts afterwards: they pick up the new ids.
 */
import { sql } from 'drizzle-orm'
import { artworkGate } from '../../libs/artworkGate/index.js'
import { createAnizipClient } from '../../libs/images/anizip/client.js'
import { transportGet } from '../../libs/images/anizip/http.js'
import { createIdsWriter } from '../../libs/images/anizip/ids.js'
import { createDefaultProxyPool } from '../../libs/images/anizip/pool.js'
import { runAnizipIds } from '../../libs/images/anizip/runIds.js'
import { createJsonStore } from '../../libs/images/anizip/state.js'
import { parseAnizipArgs } from './anizip.js'

const ID_COVERAGE_SQL = sql`SELECT
  count(*) FILTER (WHERE e.tvdb_id IS NOT NULL)::int AS with_tvdb,
  count(*) FILTER (WHERE e.tmdb_id IS NOT NULL)::int AS with_tmdb,
  count(*)::int AS anime
  FROM anime a LEFT JOIN anime_external_ids e ON e.anime_id = a.mal_id`

const main = async () => {
  const args = parseAnizipArgs(process.argv.slice(2))
  const { db, closeDb } = await import('../../libs/db.js')
  try {
    let malIds = args.malIds
    if (malIds.length === 0) {
      const rows = await db.execute(sql`
        SELECT a.mal_id AS id FROM anime a
        LEFT JOIN anime_external_ids e ON e.anime_id = a.mal_id
        WHERE e.tvdb_id IS NULL OR e.tmdb_id IS NULL
        ORDER BY a.members DESC NULLS LAST, a.mal_id
        LIMIT ${args.limit}`)
      malIds = (rows.rows as { id: number }[]).map((r) => Number(r.id))
    }

    const before = (await db.execute(ID_COVERAGE_SQL)).rows[0]
    const started = Date.now()
    const pool = await createDefaultProxyPool(transportGet, {
      perSecond: 2,
      perMinute: 90,
    })
    const client = createAnizipClient({ pool, store: createJsonStore() })
    await artworkGate.prime(malIds)
    let report: unknown
    try {
      report = await runAnizipIds(malIds, {
        client,
        writer: await createIdsWriter(),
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
    const after = (await db.execute(ID_COVERAGE_SQL)).rows[0]
    console.log(args.dry ? 'DRY RUN (nothing written to the DB)' : 'RUN')
    console.log(JSON.stringify(report, null, 2))
    console.log('client:', JSON.stringify(client.stats))
    console.log(`elapsed ${((Date.now() - started) / 1000).toFixed(1)}s`)
    console.log('ids before:', JSON.stringify(before))
    console.log('ids after: ', JSON.stringify(after))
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
