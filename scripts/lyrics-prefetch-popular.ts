/**
 * Lyrics prefetch CLI (TypeScript, Bun). LOCAL only: it asks the local web
 * app (default http://localhost:4321) for the lyrics of the most popular songs
 * that have none, so the app resolves, persists and queues them. Never run it
 * against production or at request time.
 *
 *   bun run lyrics:prefetch-popular --limit 40 [--dry-run] [--sleep-ms 2500]
 *
 * Env: LYRICS_DATABASE_URL/DATABASE_URL (local Postgres), LYRICS_PREFETCH_DAILY_MAX
 * (default 150 songs per local day), LYRICS_PREFETCH_BASE_URL.
 */
import { Pool } from 'pg'
import { createDailyBudget } from '../src/libs/lyric-aligner/budget.js'
import { loadConfig } from '../src/libs/lyric-aligner/config.js'
import { restampCuts } from '../src/libs/lyric-aligner/prefetch/restamp.js'
import {
  MIN_SLEEP_MS,
  isServerReady,
  runPrefetch,
} from '../src/libs/lyric-aligner/prefetch/run.js'
import {
  pgPrefetchCandidates,
  selectPrefetch,
} from '../src/libs/lyric-aligner/prefetch/select.js'
import { loadPrefetchState } from '../src/libs/lyric-aligner/prefetch/state.js'

export interface PrefetchArgs {
  limit: number
  dryRun: boolean
  sleepMs: number
}

/** Parse argv (`--limit N`, `--dry-run`, `--sleep-ms N`; `=` form too). */
export function parseArgs(argv: string[]): PrefetchArgs {
  const args: PrefetchArgs = { limit: 0, dryRun: false, sleepMs: 2500 }
  for (let i = 0; i < argv.length; i++) {
    const [flag = '', inline] = (argv[i] ?? '').split('=')
    if (flag === '--limit') args.limit = Number(inline ?? argv[++i])
    else if (flag === '--sleep-ms') args.sleepMs = Number(inline ?? argv[++i])
    else if (flag === '--dry-run') args.dryRun = true
    else throw new Error(`unknown argument: ${flag}`)
  }
  if (!Number.isInteger(args.limit) || args.limit <= 0 || !(args.sleepMs >= 0))
    throw new Error(
      'usage: lyrics:prefetch-popular --limit <N> [--dry-run] [--sleep-ms <ms>]'
    )
  return args
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const config = loadConfig()
  const baseUrl = (
    process.env.LYRICS_PREFETCH_BASE_URL ?? 'http://localhost:4321'
  ).replace(/\/$/, '')
  const state = loadPrefetchState(config.prefetchStateFile)
  const budget = createDailyBudget({
    path: config.prefetchBudgetFile,
    max: config.prefetchDailyMax,
  })
  const pool = new Pool({ connectionString: config.databaseUrl, max: 1 })
  let selection
  try {
    selection = selectPrefetch(await pgPrefetchCandidates(pool), state)
  } finally {
    await pool.end()
  }
  const plan = {
    queued: selection.queue.length,
    skipped: selection.skipped,
    budgetRemaining: budget.remaining(),
  }
  if (args.dryRun) {
    console.log(JSON.stringify({ dryRun: true, ...plan }))
    return
  }
  if (budget.reached()) {
    console.log(
      `[prefetch] daily limit reached (${budget.used()}/${budget.max}); resets at local midnight`
    )
    return
  }
  if (!(await isServerReady(baseUrl, fetch))) {
    console.log(`[prefetch] dev server not ready at ${baseUrl}; stopping`)
    process.exitCode = 1
    return
  }
  const controller = new AbortController()
  process.once('SIGINT', () => controller.abort())
  const restampPool = new Pool({ connectionString: config.databaseUrl, max: 1 })
  const report = await runPrefetch({
    baseUrl,
    queue: selection.queue,
    skipped: selection.skipped,
    limit: args.limit,
    sleepMs: Math.max(MIN_SLEEP_MS, args.sleepMs),
    state,
    budget,
    fetchFn: (url, init) => fetch(url, init),
    sleep: (ms) =>
      new Promise((resolve) => {
        const timer = setTimeout(resolve, ms)
        controller.signal.addEventListener('abort', () => {
          clearTimeout(timer)
          resolve()
        })
      }),
    signal: controller.signal,
    restamp: (targets) => restampCuts(restampPool, targets),
    log: console.log,
  }).finally(() => restampPool.end())
  console.log(JSON.stringify(report))
  if (report.stopped === 'errors') process.exitCode = 1
}

if (import.meta.main) {
  main().catch((error: Error) => {
    console.error(`[lyrics] ${error.name}: ${error.message}`)
    process.exit(1)
  })
}
