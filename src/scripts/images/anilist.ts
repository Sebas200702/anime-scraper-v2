import { CONFIG } from '../../config/config.js'
/**
 * AniList image backfill: missing + alternative images for characters, staff
 * and manga. Inserts only through `saveMedia` (S1 placeholder detector) and
 * never overwrites or deletes.
 *
 * Usage:
 *   bun src/scripts/images/anilist.ts --entity character|staff|manga|all \
 *     [--dry] [--limit N] [--concurrency N] [--include-stored]
 *   (--concurrency defaults to the proxy pool size; never runs without proxies)
 *
 * `--limit` caps work units per entity (characters, manga, and for staff the
 * characters of the voice route and the anime of the staff route).
 */
import { proxyManager } from '../../core/proxyManager.js'
import { closeDb } from '../../libs/db.js'
import { AnilistClient } from '../../libs/images/anilist/client.js'
import { PacedProxyPool } from '../../libs/images/anilist/pool.js'
import { runCharacters } from '../../libs/images/anilist/runCharacters.js'
import { runManga } from '../../libs/images/anilist/runManga.js'
import { runStaff } from '../../libs/images/anilist/runStaff.js'
import type {
  RunContext,
  RunSummary,
} from '../../libs/images/anilist/runTypes.js'

const ENTITIES = ['character', 'staff', 'manga'] as const

const arg = (name: string): string | undefined => {
  const index = process.argv.indexOf(`--${name}`)
  return index >= 0 ? process.argv[index + 1] : undefined
}
const flag = (name: string) => process.argv.includes(`--${name}`)
const intArg = (name: string): number | undefined => {
  const value = arg(name)
  return value === undefined ? undefined : Number(value)
}

const assertLocalDatabase = () => {
  const host = new URL(CONFIG.DATABASE_URL).hostname
  if (host !== '127.0.0.1' && host !== 'localhost') {
    console.error(`Refusing to run: DATABASE_URL host is ${host}, not local.`)
    process.exit(1)
  }
}

const main = async () => {
  assertLocalDatabase()
  const entity = arg('entity') ?? 'all'
  if (entity !== 'all' && !ENTITIES.includes(entity as never)) {
    console.error(`--entity must be character|staff|manga|all (got ${entity})`)
    process.exit(1)
  }

  proxyManager.init()
  const proxyUrls = proxyManager.proxies.map((p) => p.url)
  if (proxyUrls.length === 0) {
    console.error('No proxies loaded (proxies.json): refusing to run direct.')
    process.exit(1)
  }
  // One worker per proxy, one request in flight per proxy (the pool enforces it).
  const concurrency = intArg('concurrency') ?? proxyUrls.length
  const pool = new PacedProxyPool(proxyUrls)
  const client = new AnilistClient({ pool })

  const ctx: RunContext = {
    dry: flag('dry'),
    limit: intArg('limit'),
    concurrency,
    includeStored: flag('include-stored'),
    reportDir: '.cache/images/anilist/reports',
    progress: (label, done, total) => {
      if (done % 25 === 0 || done === total)
        console.log(
          `[${label}] ${done}/${total} requests=${client.requests} cache=${client.cacheHits} proxies=${pool.aliveCount()}`
        )
    },
  }

  const started = Date.now()
  const summaries: RunSummary[] = []
  const runs = { character: runCharacters, staff: runStaff, manga: runManga }
  for (const name of ENTITIES) {
    if (entity !== 'all' && entity !== name) continue
    const summary = await runs[name](client, ctx)
    summaries.push(summary)
    if (summary.aborted) {
      console.error(
        `${name}: every proxy died or was banned; rerun to resume from cache.`
      )
      break
    }
  }

  console.log(
    JSON.stringify(
      {
        dry: ctx.dry,
        concurrency,
        seconds: Math.round((Date.now() - started) / 1000),
        requests: client.requests,
        cacheHits: client.cacheHits,
        summaries,
      },
      null,
      2
    )
  )
  await closeDb()
}

await main()
