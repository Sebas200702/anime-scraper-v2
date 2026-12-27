/**
 * Merges duplicate artists. Dry by default; `--help` lists the options.
 */
import { CONFIG } from '../config/config.js'
import {
  type Deps,
  HELP,
  runMergeArtists,
} from '../libs/artist-merge/command.js'
import { readThemesPages } from '../libs/artist-merge/themes.js'
import { createSparqlClient } from '../libs/images/wikidata/client.js'
import { transportGet } from '../libs/images/wikidata/http.js'
import { createJsonStore } from '../libs/images/wikidata/state.js'
import {
  assertLocalDatabase,
  cacheDirFor,
} from '../libs/wikidata-facts/args.js'

export { type Deps, runMergeArtists }

const main = async () => {
  const argv = process.argv.slice(2)
  if (argv.includes('--help')) return console.log(HELP)
  assertLocalDatabase(CONFIG.DATABASE_URL, argv.includes('--allow-remote'))
  const target = new URL(CONFIG.DATABASE_URL)
  console.log(`database: ${target.host}${target.pathname}`)
  const { db, closeDb } = await import('../libs/db.js')
  try {
    await runMergeArtists(argv, {
      db,
      pages: await readThemesPages('.cache/animethemes'),
      client: createSparqlClient({
        http: transportGet,
        store: createJsonStore(cacheDirFor(CONFIG.DATABASE_URL)),
        maxAttempts: 5,
        requireBindings: true,
      }),
      outDir: '.cache/artist-merge',
      log: (text) => console.log(text),
    })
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
