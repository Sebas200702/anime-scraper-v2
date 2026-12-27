/**
 * TMDB logos for the studios that have none; see `docs/images/STUDIOS.md`.
 *
 * Usage: bun run images:studios [--dry] [--allow-remote]
 * Needs `TMDB_API_KEY`.
 *
 * `--export-production <run dir>...` only writes `load.sql` and `undo.sql` into
 * `.cache/images/studios/production/` from the `rows.json` of those runs.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CONFIG } from '../../config/config.js'
import { closeDb } from '../../libs/db.js'
import { assertWritableTarget } from '../../libs/images/anidb/db-guard.js'
import {
  EXCLUDED_STUDIOS,
  REVIEWED_STUDIOS,
} from '../../libs/images/studios/exclusions.js'
import { exportProduction } from '../../libs/images/studios/export.js'
import { parseStudioArgs, runStudios } from '../../libs/images/studios/run.js'
import { loadStudios } from '../../libs/images/studios/store.js'
import { createTmdb } from '../../libs/images/studios/tmdb.js'
import { mediaRepository } from '../../repositories/media.js'
import { tmdbApiKey } from '../../services/tmdb.js'

const CACHE = '.cache/images/studios'

const main = async () => {
  const argv = process.argv.slice(2)
  if (argv[0] === '--export-production') {
    const runs = argv.slice(1)
    if (!runs.length)
      throw new Error('--export-production needs run directories')
    console.log(await exportProduction(runs, join(CACHE, 'production')))
    return
  }
  const args = parseStudioArgs(argv.filter((a) => a !== '--allow-remote'))
  if (!tmdbApiKey()) throw new Error('TMDB_API_KEY is not set')
  if (!args.dry) {
    const remote = assertWritableTarget(
      CONFIG.DATABASE_URL,
      argv.includes('--allow-remote')
    )
    if (remote) console.log(`writing to remote database ${remote}`)
  }
  const responses = join(CACHE, 'tmdb')
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const out = join(CACHE, `${stamp}${args.dry ? '-dry' : ''}`)
  await mkdir(responses, { recursive: true })
  await mkdir(out, { recursive: true })

  const tmdb = createTmdb({
    key: tmdbApiKey(),
    fetch: (url) =>
      fetch(url, {
        headers: { 'User-Agent': 'anime-image-backfill/1.0' },
        signal: AbortSignal.timeout(20_000),
      }),
    sleep: (ms) => Bun.sleep(ms),
    read: (name) => readFile(join(responses, name), 'utf8').catch(() => null),
    write: (name, text) => writeFile(join(responses, name), text),
  })
  const counts = await runStudios(args, {
    studios: loadStudios,
    companies: tmdb.companies,
    logo: tmdb.logo,
    excluded: EXCLUDED_STUDIOS,
    reviewed: REVIEWED_STUDIOS,
    write: (rows) => mediaRepository.saveMedia(rows, 'tmdb'),
    save: (name, text) => writeFile(join(out, name), text),
  })
  console.log(counts, `-> ${out}`)
}

await main().finally(closeDb)
