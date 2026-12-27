/**
 * Removes the artwork the foreign-artwork audit judged `foreign`, the wrong
 * ids behind it and contaminated episode values.
 *
 * Usage: bun src/scripts/images/foreignArtworkCleanup.ts [--apply]
 *   [--mal-id 1,2] [--report <directory>] [--out dir]
 *
 * Reads `report.json` and writes `cleanup.sql`, `undo.sql` and `local-fix.sql` next to it, or in
 * `--out`.
 * Default is a dry run; `--apply` executes `cleanup.sql`. Refuses a
 * DATABASE_URL that is not local: run the files with `psql` elsewhere.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import pg from 'pg'
import { CONFIG } from '../../config/config.js'
import { loadCatalogue } from '../../libs/images/foreignArtwork/data.js'
import { CACHE_DIR } from '../../libs/images/foreignArtwork/ownerCache.js'
import {
  type Report,
  buildPlan,
} from '../../libs/images/foreignArtworkCleanup/plan.js'
import { printPlan } from '../../libs/images/foreignArtworkCleanup/print.js'
import {
  buildCleanupSql,
  buildLocalFixSql,
  buildUndoSql,
} from '../../libs/images/foreignArtworkCleanup/sql.js'

const parseArgs = (argv: string[]) => {
  const args = {
    apply: false,
    malIds: null as number[] | null,
    out: CACHE_DIR,
    report: CACHE_DIR,
  }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--apply') args.apply = true
    else if (argv[i] === '--out') {
      args.out = argv[++i] ?? ''
      if (!args.out) throw new Error('Invalid --out')
    } else if (argv[i] === '--report') {
      args.report = argv[++i] ?? ''
      if (!args.report) throw new Error('Invalid --report')
    } else if (argv[i] === '--mal-id') {
      args.malIds = (argv[++i] ?? '').split(',').map(Number)
      if (!args.malIds.every((id) => Number.isInteger(id) && id > 0))
        throw new Error('Invalid --mal-id')
    } else throw new Error(`Unknown argument: ${argv[i]}`)
  }
  return args
}

const main = async () => {
  const args = parseArgs(process.argv.slice(2))
  const { hostname } = new URL(CONFIG.DATABASE_URL)
  if (hostname !== 'localhost' && hostname !== '127.0.0.1')
    throw new Error(`Refusing non-local database host: ${hostname}`)
  const report: Report = JSON.parse(
    await readFile(`${args.report}/report.json`, 'utf8')
  )
  const only = args.malIds && new Set(args.malIds)
  if (only) {
    report.entries = report.entries.filter((e) => only.has(e.malId))
    report.episodes = report.episodes.filter((e) => only.has(e.malId))
  }
  const catalogue = await loadCatalogue()
  const client = new pg.Client({ connectionString: CONFIG.DATABASE_URL })
  await client.connect()
  try {
    const result = await buildPlan(client, catalogue, report)
    // A limited run must not replace the full files.
    const name = only ? `-${[...only].join('-')}` : ''
    await mkdir(args.out, { recursive: true })
    const cleanup = `${args.out}/cleanup${name}.sql`
    const undo = `${args.out}/undo${name}.sql`
    const sql = buildCleanupSql(result.plan)
    await writeFile(cleanup, sql)
    await writeFile(undo, buildUndoSql())
    const fix = `${args.out}/local-fix${name}.sql`
    await writeFile(fix, buildLocalFixSql(result.plan))
    console.log(args.apply ? 'APPLY' : 'DRY RUN (nothing written to the DB)')
    printPlan(result, catalogue)
    console.log(`files: ${cleanup} ${undo} ${fix}`)
    if (!args.apply) return
    await client.query(sql)
    console.log('applied')
  } finally {
    await client.end()
  }
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
