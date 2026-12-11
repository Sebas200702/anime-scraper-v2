/**
 * AnimeThemes backfill: gives existing tracks without a playable
 * `music_resolution` their `music_version` + `music_resolution` rows, matched
 * per anime by type + sequence, else normalized title. Never creates `music`
 * rows; unmatched/ambiguous themes go to `.cache/music-animethemes/report.json`.
 *
 * Usage: bun src/scripts/music/animethemesBackfill.ts [--dry] [--limit N] [--offset N]
 *        [--concurrency N] [--batch N] [--source auto|rest|graphql] [--force]
 *   --limit N        anime to process (default 500)
 *   --offset N       skip the first N pending anime (most unplayable tracks first)
 *   --concurrency N  batches in flight (default 8)
 *   --batch N        MAL ids per request (default 25)
 *   --source S       auto (default: REST, then GraphQL when REST is 5xx) | rest | graphql
 *   --force          reprocess anime a previous real run already handled
 * Every request goes through a proxy (one in flight per proxy, paced per IP);
 * it never goes direct. Real runs write the LOCAL database only.
 * Docs: docs/MUSIC-ANIMETHEMES-BACKFILL.md
 */
import { CONFIG } from '../../config/config.js'
import {
  type TransportChoice,
  createAnimeThemesClient,
} from '../../libs/music/animethemesBackfill/client.js'
import {
  countPlayable,
  createDbWriter,
  loadTracksByAnime,
} from '../../libs/music/animethemesBackfill/db.js'
import { transportGet } from '../../libs/music/animethemesBackfill/http.js'
import { createDefaultProxyPool } from '../../libs/music/animethemesBackfill/pool.js'
import { runBackfill } from '../../libs/music/animethemesBackfill/run.js'
import {
  createJsonStore,
  createProcessedSet,
} from '../../libs/music/animethemesBackfill/store.js'

export interface BackfillArgs {
  dry: boolean
  limit: number
  concurrency: number
  batch: number
  offset: number
  force: boolean
  source: TransportChoice
}

export const parseBackfillArgs = (argv: readonly string[]): BackfillArgs => {
  const args: BackfillArgs = {
    dry: false,
    limit: 500,
    concurrency: 8,
    batch: 25,
    offset: 0,
    force: false,
    source: 'auto',
  }
  const int = (raw: string | undefined, flag: string, min = 1) => {
    const n = Number(raw)
    if (!Number.isInteger(n) || n < min) throw new Error(`Invalid ${flag}`)
    return n
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dry') args.dry = true
    else if (arg === '--force') args.force = true
    else if (arg === '--offset') args.offset = int(argv[++i], arg, 0)
    else if (arg === '--limit') args.limit = int(argv[++i], arg)
    else if (arg === '--concurrency') args.concurrency = int(argv[++i], arg)
    else if (arg === '--source') {
      const v = argv[++i]
      if (v !== 'auto' && v !== 'rest' && v !== 'graphql')
        throw new Error('Invalid --source')
      args.source = v
    } else if (arg === '--batch') args.batch = int(argv[++i], arg)
    else throw new Error(`Unknown argument: ${arg}`)
  }
  return args
}

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])
const assertLocalDb = (): void => {
  const url = new URL(CONFIG.DATABASE_URL)
  const name = url.pathname.replace(/^\//, '')
  if (!LOCAL_HOSTS.has(url.hostname) || name !== 'anidev') {
    throw new Error(
      `refusing to write: DATABASE_URL must be local db "anidev" (got ${url.hostname}/${name})`
    )
  }
}

const main = async () => {
  const args = parseBackfillArgs(process.argv.slice(2))
  if (!args.dry) assertLocalDb()
  const { closeDb } = await import('../../libs/db.js')
  try {
    const tracksByAnime = await loadTracksByAnime()
    const animeIds = [...tracksByAnime.entries()]
      .map(([id, tracks]) => ({
        id,
        gap: tracks.filter((t) => !t.playable).length,
      }))
      .sort((a, b) => b.gap - a.gap || a.id - b.id)
      .map((a) => a.id)
    const store = createJsonStore()
    const processed = await createProcessedSet(store)
    const pending = animeIds.filter((id) => args.force || !processed.has(id))
    const targets = pending.slice(args.offset, args.offset + args.limit)
    console.log(
      `anime with an unplayable track: ${animeIds.length}; pending ${pending.length}; this run ${targets.length}`
    )
    const before = await countPlayable()
    const pool = await createDefaultProxyPool(transportGet, {
      perSecond: 1,
      perMinute: 60,
    })
    const client = createAnimeThemesClient({ pool, store, source: args.source })
    const started = Date.now()
    let report: unknown
    try {
      report = await runBackfill(targets, {
        client,
        writer: createDbWriter(),
        tracksByAnime,
        processed,
        dry: args.dry,
        force: args.force,
        concurrency: args.concurrency,
        batchSize: args.batch,
        log: (line) => line.startsWith('progress') || console.log(line),
      })
    } catch (error) {
      console.error(
        `STOPPED: ${error instanceof Error ? error.message : error}`
      )
      report = (error as { report?: unknown }).report
      process.exitCode = 1
    }
    const after = await countPlayable()
    console.log(args.dry ? 'DRY RUN (nothing written)' : 'RUN')
    console.log(JSON.stringify(report, null, 2))
    console.log(
      'client:',
      JSON.stringify(client.stats),
      'pool:',
      JSON.stringify(pool.stats)
    )
    const secs = (Date.now() - started) / 1000
    const requests = client.stats.requests
    const perMin = (requests / secs) * 60
    console.log(
      `measured ${perMin.toFixed(0)} req/min (${requests} requests in ${secs.toFixed(1)}s, concurrency ${args.concurrency}, batch ${args.batch})`
    )
    const remaining = Math.max(pending.length - args.offset - targets.length, 0)
    if (requests > 0 && remaining > 0) {
      const reqPerAnime = requests / Math.max(targets.length, 1)
      const eta = (remaining * reqPerAnime) / (requests / secs) / 60
      console.log(
        `ETA full run: ~${eta.toFixed(0)} min for ${remaining} more anime at the measured rate`
      )
    }
    console.log('playable before:', JSON.stringify(before))
    console.log('playable after: ', JSON.stringify(after))
  } finally {
    await closeDb()
  }
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error)
    process.exit(1)
  })
}
