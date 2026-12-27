/**
 * Age, height, weight and blood type from the labelled lines of
 * `character.about`, into empty columns only. Birthdays are only counted.
 * No network. Running it again is safe.
 *
 * Usage: bun src/scripts/enrichCharacterAboutFacts.ts [--dry] [--limit N]
 *        [--allow-remote]
 */
import { CONFIG } from '../config/config.js'
import { parseAboutArgs } from '../libs/about-facts/args.js'
import { runAboutFacts } from '../libs/about-facts/run.js'
import { createAboutStore } from '../libs/about-facts/store.js'
import { assertLocalDatabase } from '../libs/wikidata-facts/args.js'

const main = async () => {
  const args = parseAboutArgs(process.argv.slice(2))
  assertLocalDatabase(CONFIG.DATABASE_URL, args.allowRemote)
  const target = new URL(CONFIG.DATABASE_URL)
  console.log(`database: ${target.host}${target.pathname}`)
  const { db, closeDb } = await import('../libs/db.js')
  try {
    const report = await runAboutFacts({
      store: createAboutStore(db),
      dry: args.dry,
      limit: args.limit,
    })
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
