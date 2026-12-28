/**
 * The scheduled enrichment: fills what new or incomplete entities lack.
 *
 * Usage: bun dist/src/scripts/enrichRefresh.js [--dry] [--allow-remote]
 *        [--deadline SECONDS] [--limit N] [--only step,step]
 *        [--rate N] [--daily-cap N] [--drain]
 *        [--passes N] [--min-yield PERCENT] [--gap MINUTES]
 *
 * `--dry` only counts what is due: no provider is called, nothing is written.
 * `--limit` is per step. Exit 1 when a step failed. The last three are for the
 * author pictures: requests a second (2, at most 8), requests a day (3000) and
 * passes until one finds under 2% new.
 */
import { CONFIG } from '../config/config.js'
import { parseRefreshArgs } from '../libs/enrich-refresh/args.js'
import { LOCKED_EXIT, withRefreshLock } from '../libs/enrich-refresh/lock.js'
import { exitCode, runRefresh } from '../libs/enrich-refresh/runner.js'
import { createState } from '../libs/enrich-refresh/state.js'
import { refreshSteps } from '../libs/enrich-refresh/steps/index.js'
import { createThemesPages } from '../libs/enrich-refresh/themes.js'
import { assertLocalDatabase } from '../libs/wikidata-facts/args.js'

const main = async () => {
  const args = parseRefreshArgs(process.argv.slice(2))
  assertLocalDatabase(CONFIG.DATABASE_URL, args.allowRemote)
  const { db, pool, closeDb } = await import('../libs/db.js')
  const themes = createThemesPages()
  try {
    const all = refreshSteps(db, themes, args)
    const chosen = all.filter((s) => args.only?.includes(s.name) ?? true)
    const unknown = args.only?.filter((n) => !all.some((s) => s.name === n))
    if (unknown?.length) throw new Error(`Unknown step: ${unknown.join(',')}`)
    const ran = await withRefreshLock(
      pool,
      () =>
        runRefresh(chosen, {
          state: createState(db),
          dry: args.dry,
          limit: args.limit,
          deadline: Date.now() + args.deadlineSeconds * 1_000,
        }),
      chosen.map((s) => s.name)
    )
    if (!ran) {
      console.error(
        `enrich:refresh skipped: another run holds a lock on one of its steps; nothing done (exit ${LOCKED_EXIT})`
      )
      process.exitCode = LOCKED_EXIT
      return
    }
    console.log(args.dry ? 'DRY RUN (nothing asked or written)' : 'RUN')
    console.table(ran.value)
    process.exitCode = exitCode(ran.value)
  } finally {
    await themes.remove()
    await closeDb()
  }
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
