/**
 * Music covers for `music_media` gaps from free keyless sources: Deezer search
 * (`album.cover_xl`, 1000x1000) and, for tracks with a Spotify link, Spotify
 * oEmbed. Matches need normalized title AND artist >= 0.85 similarity.
 *
 * Usage: bun src/scripts/images/deezer.ts [--dry] [--limit N] [--concurrency N]
 * `--limit` defaults to every track without a cover. Every request goes
 * through a proxy (one in flight per proxy); never a direct connection.
 */
import { sql } from 'drizzle-orm'
import { createDeezerClient } from '../../libs/images/deezer/client.js'
import { runDeezer } from '../../libs/images/deezer/run.js'
import { createDbWriter } from '../../libs/images/music/db-writer.js'
import { transportGet } from '../../libs/images/music/http.js'
import { createDefaultProxyPool } from '../../libs/images/music/pool.js'
import {
  createJsonStore,
  createProcessedSet,
} from '../../libs/images/music/state.js'

export interface DeezerArgs {
  dry: boolean
  /** Infinity = everything without a cover. */
  limit: number
  concurrency: number
}

export const parseDeezerArgs = (argv: readonly string[]): DeezerArgs => {
  const args: DeezerArgs = {
    dry: false,
    limit: Number.POSITIVE_INFINITY,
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
    } else throw new Error(`Unknown argument: ${arg}`)
  }
  return args
}

const COVERAGE_SQL = sql`SELECT
  (SELECT count(*) FROM music_media WHERE source = 'deezer')::int AS deezer_rows,
  (SELECT count(*) FROM music_media WHERE source = 'spotify')::int AS spotify_rows,
  (SELECT count(*) FROM music m WHERE NOT EXISTS (SELECT 1 FROM music_media x
     WHERE x.music_id = m.id AND x.media_type = 'cover'))::int AS music_without_cover`

const CACHE_DIR = '.cache/images/deezer'

const main = async () => {
  const args = parseDeezerArgs(process.argv.slice(2))
  const { db, closeDb } = await import('../../libs/db.js')
  try {
    const processed = await createProcessedSet(createJsonStore(CACHE_DIR))
    const rows = await db.execute(sql`
      SELECT m.id, m.title,
        coalesce(array_agg(DISTINCT a.name) FILTER (WHERE a.name IS NOT NULL), '{}') AS artists,
        (SELECT s.url FROM music_stream s WHERE s.music_id = m.id AND s.provider = 'spotify' LIMIT 1) AS spotify_url
      FROM music m
      LEFT JOIN music_artist ma ON ma.music_id = m.id
      LEFT JOIN artist a ON a.id = ma.artist_id
      WHERE m.title IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM music_media x WHERE x.music_id = m.id AND x.media_type = 'cover')
      GROUP BY m.id
      ORDER BY m.id`)
    const targets = (
      rows.rows as {
        id: number
        title: string
        artists: string[]
        spotify_url: string | null
      }[]
    )
      .filter((r) => !processed.has(String(r.id)))
      .slice(0, args.limit)
      .map((r) => ({
        musicId: Number(r.id),
        title: r.title,
        artists: r.artists,
        spotifyUrl: r.spotify_url ?? undefined,
      }))

    const before = (await db.execute(COVERAGE_SQL)).rows[0]
    const started = Date.now()
    // Deezer: ~50 req / 5 s per IP; stay well under it per proxy.
    const deezer = await createDefaultProxyPool(transportGet, {
      perSecond: 2,
      perMinute: 100,
    })
    const spotify = await createDefaultProxyPool(transportGet, {
      perSecond: 1,
      perMinute: 30,
    })
    const client = createDeezerClient({ deezer, spotify })
    const requests = () => deezer.stats.requests + spotify.stats.requests
    const perMinute = () =>
      Math.round((requests() / ((Date.now() - started) / 1000)) * 60)
    let report: unknown
    try {
      report = await runDeezer(targets, {
        client,
        writer: await createDbWriter(),
        processed,
        dry: args.dry,
        concurrency: args.concurrency || deezer.size(),
        onProgress: (done, r) =>
          console.log(
            `progress ${done}/${targets.length} matched=${r.matched} spotify=${r.spotifyMatched} noMatch=${r.noMatch} ambiguous=${r.ambiguous} failed=${r.failed} ${perMinute()} req/min`
          ),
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
    console.log('client:', JSON.stringify(client.stats))
    console.log(
      `measured ${perMinute()} req/min over ${deezer.size()} proxies; elapsed ${secs.toFixed(1)}s`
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
