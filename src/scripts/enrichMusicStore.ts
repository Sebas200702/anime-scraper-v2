/**
 * One-off: album, duration and release date from the Apple lookup, for songs
 * with an Apple id that still lack any of them. Empty columns only.
 *
 * Usage: bun src/scripts/enrichMusicStore.ts [--dry] [--limit N]
 *        [--skip ID,ID] [--allow-remote]
 *
 * Misses are dated under `.cache/music-store/` and skipped for 180 days.
 * The matches of the run are written there too, for review.
 */
import { CONFIG } from '../config/config.js'
import { createJsonStore } from '../libs/images/wikidata/state.js'
import { createAppleGet } from '../libs/music/apple/http.js'
import { runApple } from '../libs/music/apple/run.js'
import {
  assertLocalDatabase,
  cacheDirFor,
} from '../libs/wikidata-facts/args.js'

const parseArgs = (argv: readonly string[]) => {
  const args = {
    dry: false,
    allowRemote: false,
    limit: undefined as number | undefined,
    skip: [] as number[],
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dry') args.dry = true
    else if (arg === '--allow-remote') args.allowRemote = true
    else if (arg === '--skip') {
      args.skip = (argv[++i] ?? '').split(',').map(Number)
      if (!args.skip.every((id) => Number.isInteger(id) && id > 0))
        throw new Error('Invalid --skip')
    } else if (arg === '--limit') {
      args.limit = Number(argv[++i])
      if (!Number.isInteger(args.limit) || args.limit <= 0)
        throw new Error('Invalid --limit')
    } else throw new Error(`Unknown argument: ${arg}`)
  }
  return args
}

const main = async () => {
  const args = parseArgs(process.argv.slice(2))
  assertLocalDatabase(CONFIG.DATABASE_URL, args.allowRemote)
  const target = new URL(CONFIG.DATABASE_URL)
  console.log(`database: ${target.host}${target.pathname}`)
  const { closeDb } = await import('../libs/db.js')
  const { findAppleTargets, musicMetaRepository } = await import(
    '../repositories/musicMeta.js'
  )
  try {
    const cache = createJsonStore(
      cacheDirFor(CONFIG.DATABASE_URL).replace('wikidata-facts', 'music-store')
    )
    const { report, matches } = await runApple(
      {
        targets: findAppleTargets,
        save: musicMetaRepository.saveMusicMeta,
        get: createAppleGet(),
        marks: {
          get: async () =>
            (await cache.get<Record<string, string>>('misses')) ?? {},
          set: (marks) => cache.set('misses', marks),
        },
      },
      args
    )
    await cache.set(args.dry ? 'matches-dry' : 'matches', matches)
    console.log(args.dry ? 'DRY RUN (nothing written to the DB)' : 'RUN')
    console.log(JSON.stringify(report, null, 2))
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
