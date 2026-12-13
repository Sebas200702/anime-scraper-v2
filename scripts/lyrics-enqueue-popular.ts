/**
 * Queue feeder CLI (TypeScript, Bun). LOCAL databases only.
 *
 *   bun run lyrics:enqueue-popular --limit 30 [--dry-run]
 *   bun run lyrics:enqueue-popular --restamp [--dry-run]
 *
 * Creates `pending` `music_lyric_cut` rows (`version:<id>`) for the songs of
 * the most popular anime that already have synced lyrics and no aligned cut,
 * so `lyrics:align --watch` fills them gradually. Idempotent; prints counts.
 * `--restamp` puts the pending cuts the lyrics prefetch touched back behind
 * real user requests (see prefetch/restamp.ts).
 */
import { Pool } from 'pg'
import { loadConfig } from '../src/libs/lyric-aligner/config.js'
import {
  enqueuePopular,
  pgEnqueueDb,
} from '../src/libs/lyric-aligner/db/enqueue.js'
import {
  foundTargets,
  restampCuts,
} from '../src/libs/lyric-aligner/prefetch/restamp.js'
import { loadPrefetchState } from '../src/libs/lyric-aligner/prefetch/state.js'

export interface EnqueueArgs {
  limit: number
  dryRun: boolean
  restamp: boolean
}

const USAGE =
  'usage: lyrics:enqueue-popular (--limit <N> | --restamp) [--dry-run]'
const validLimit = (limit: number) => Number.isInteger(limit) && limit > 0

/** Parse argv (`--limit N` or `--limit=N`, `--restamp`, `--dry-run`). */
export function parseArgs(argv: string[]): EnqueueArgs {
  const args: EnqueueArgs = {
    limit: 0,
    dryRun: false,
    restamp: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const [flag = '', inline] = (argv[i] ?? '').split('=')
    if (flag === '--limit') args.limit = Number(inline ?? argv[++i])
    else if (flag === '--restamp') args.restamp = true
    else if (flag === '--dry-run') args.dryRun = true
    else throw new Error(`unknown argument: ${flag}`)
  }
  if (args.restamp ? args.limit !== 0 : !validLimit(args.limit))
    throw new Error(USAGE)
  return args
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const config = loadConfig()
  const pool = new Pool({ connectionString: config.databaseUrl, max: 1 })
  try {
    if (args.restamp) {
      const targets = foundTargets(loadPrefetchState(config.prefetchStateFile))
      const restamped = await restampCuts(pool, targets, args.dryRun)
      console.log(
        JSON.stringify({
          restamped,
          songs: targets.length,
          dryRun: args.dryRun,
        })
      )
      return
    }
    console.log(JSON.stringify(await enqueuePopular(pgEnqueueDb(pool), args)))
  } finally {
    await pool.end()
  }
}

if (import.meta.main) {
  main().catch((error: Error) => {
    console.error(`[lyrics] ${error.name}: ${error.message}`)
    process.exit(1)
  })
}
