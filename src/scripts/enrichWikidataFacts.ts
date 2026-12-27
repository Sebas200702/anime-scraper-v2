/**
 * Wikidata facts into empty columns, matched by exact id: staff (gender,
 * date_of_birth, birthday), character (gender, date_of_birth, blood_type,
 * height) and anime companies (established).
 *
 * Usage: bun src/scripts/enrichWikidataFacts.ts [--dry] [--limit N]
 *        [--only staff,character,producer] [--fresh] [--gap-ms N]
 *        [--allow-remote]
 */
import { CONFIG } from '../config/config.js'
import { createSparqlClient } from '../libs/images/wikidata/client.js'
import { transportGet } from '../libs/images/wikidata/http.js'
import {
  createJsonStore,
  createProcessedSet,
} from '../libs/images/wikidata/state.js'
import {
  assertLocalDatabase,
  cacheDirFor,
  parseArgs,
} from '../libs/wikidata-facts/args.js'
import { exitCodeFor, runFacts } from '../libs/wikidata-facts/run.js'
import { createFactsStore } from '../libs/wikidata-facts/store.js'

const main = async () => {
  const args = parseArgs(process.argv.slice(2))
  assertLocalDatabase(CONFIG.DATABASE_URL, args.allowRemote)
  const target = new URL(CONFIG.DATABASE_URL)
  console.log(`database: ${target.host}${target.pathname}`)
  const { db, closeDb } = await import('../libs/db.js')
  try {
    // Resume marks are per server and database: another one starts from zero.
    const cache = createJsonStore(cacheDirFor(CONFIG.DATABASE_URL))
    const client = createSparqlClient({
      http: transportGet,
      store: cache,
      gapMs: args.gapMs,
      maxAttempts: 5,
      requireBindings: true,
    })
    const started = Date.now()
    const report = await runFacts(args.only, {
      client,
      store: createFactsStore(db),
      processed: await createProcessedSet(cache),
      dry: args.dry,
      limit: args.limit,
      fresh: args.fresh,
      log: console.log,
    })
    process.exitCode = exitCodeFor(report)
    console.log(args.dry ? 'DRY RUN (nothing written to the DB)' : 'RUN')
    console.log(JSON.stringify(report, null, 2))
    console.log(
      `queries: ${JSON.stringify(client.stats)}, seconds: ${Math.round((Date.now() - started) / 1000)}`
    )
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
