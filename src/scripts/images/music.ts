/**
 * Music covers for `music_media` gaps: iTunes Search (JP then US storefront,
 * entity=song) and, if that fails, MusicBrainz recording search + Cover Art
 * Archive. A match is accepted only when the normalized title AND artist both
 * reach 0.85 similarity (Levenshtein ratio); different-artist hits are
 * "ambiguous" and skipped.
 *
 * Usage: bun src/scripts/images/music.ts [--dry] [--limit N] [--concurrency N]
 * Every request goes through a proxy (one in flight per proxy; iTunes 15/min
 * per IP, MusicBrainz 1/s per IP); never a direct connection.
 */
import { sql } from 'drizzle-orm'
import { createMusicClient } from '../../libs/images/music/client.js'
import { createDbWriter } from '../../libs/images/music/db-writer.js'
import { transportGet } from '../../libs/images/music/http.js'
import { createDefaultProxyPool } from '../../libs/images/music/pool.js'
import { runMusic } from '../../libs/images/music/run.js'
import {
  createJsonStore,
  createProcessedSet,
} from '../../libs/images/music/state.js'

export interface MusicArgs {
  dry: boolean
  limit: number
  concurrency: number
}

export const parseMusicArgs = (argv: readonly string[]): MusicArgs => {
  const args: MusicArgs = { dry: false, limit: 500, concurrency: 0 }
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
  (SELECT count(*) FROM music_media WHERE media_type = 'cover')::int AS cover_rows,
  (SELECT count(*) FROM music_media WHERE source = 'itunes')::int AS itunes_rows,
  (SELECT count(*) FROM music_media WHERE source = 'musicbrainz')::int AS musicbrainz_rows,
  (SELECT count(*) FROM music m WHERE NOT EXISTS (SELECT 1 FROM music_media x
     WHERE x.music_id = m.id AND x.media_type = 'cover'))::int AS music_without_cover`

const main = async () => {
  const args = parseMusicArgs(process.argv.slice(2))
  const { db, closeDb } = await import('../../libs/db.js')
  try {
    const store = createJsonStore()
    const processed = await createProcessedSet(store)
    const rows = await db.execute(sql`
      SELECT m.id, m.title,
        coalesce(array_agg(DISTINCT a.name) FILTER (WHERE a.name IS NOT NULL), '{}') AS artists
      FROM music m
      LEFT JOIN music_artist ma ON ma.music_id = m.id
      LEFT JOIN artist a ON a.id = ma.artist_id
      WHERE m.title IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM music_media x WHERE x.music_id = m.id AND x.media_type = 'cover')
      GROUP BY m.id
      ORDER BY m.id
      LIMIT ${args.limit * 3}`)
    const targets = (
      rows.rows as { id: number; title: string; artists: string[] }[]
    )
      .filter((r) => !processed.has(String(r.id)))
      .slice(0, args.limit)
      .map((r) => ({
        musicId: Number(r.id),
        title: r.title,
        artists: r.artists,
      }))

    const before = (await db.execute(COVERAGE_SQL)).rows[0]
    const started = Date.now()
    const itunes = await createDefaultProxyPool(transportGet, {
      perSecond: 1,
      perMinute: 15,
    })
    const musicbrainz = await createDefaultProxyPool(transportGet, {
      perSecond: 1,
      perMinute: 45,
    })
    const caa = await createDefaultProxyPool(transportGet, {
      perSecond: 2,
      perMinute: 60,
    })
    const client = createMusicClient({ itunes, musicbrainz, caa, store })
    let report: unknown
    try {
      report = await runMusic(targets, {
        client,
        writer: await createDbWriter(),
        processed,
        dry: args.dry,
        concurrency: args.concurrency || itunes.size(),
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
    const requests =
      itunes.stats.requests + musicbrainz.stats.requests + caa.stats.requests
    console.log(args.dry ? 'DRY RUN (nothing written to the DB)' : 'RUN')
    console.log(JSON.stringify(report, null, 2))
    console.log('client:', JSON.stringify(client.stats))
    console.log(
      `measured ${((requests / secs) * 60).toFixed(0)} req/min over ${itunes.size()} proxies; elapsed ${secs.toFixed(1)}s`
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
