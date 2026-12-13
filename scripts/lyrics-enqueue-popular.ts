/**
 * Queue feeder CLI (TypeScript, Bun). LOCAL databases only.
 *
 *   bun run lyrics:enqueue-popular --limit 30 [--dry-run]
 *
 * Creates `pending` `music_lyric_cut` rows (`version:<id>`) for the songs of
 * the most popular anime that already have synced lyrics and no aligned cut,
 * so `lyrics:align --watch` fills them gradually. Idempotent; prints counts.
 */
import { Pool } from 'pg'
import { loadConfig } from '../src/libs/lyric-aligner/config.js'
import {
  enqueuePopular,
  pgEnqueueDb,
} from '../src/libs/lyric-aligner/db/enqueue.js'

export interface EnqueueArgs {
  limit: number
  dryRun: boolean
}

/** Parse argv (`--limit N` or `--limit=N`, `--dry-run`). */
export function parseArgs(argv: string[]): EnqueueArgs {
  const args: EnqueueArgs = { limit: 0, dryRun: false }
  for (let i = 0; i < argv.length; i++) {
    const [flag = '', inline] = (argv[i] ?? '').split('=')
    if (flag === '--limit') args.limit = Number(inline ?? argv[++i])
    else if (flag === '--dry-run') args.dryRun = true
    else throw new Error(`unknown argument: ${flag}`)
  }
  if (!Number.isInteger(args.limit) || args.limit <= 0)
    throw new Error('usage: lyrics:enqueue-popular --limit <N> [--dry-run]')
  return args
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const pool = new Pool({ connectionString: loadConfig().databaseUrl, max: 1 })
  try {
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
