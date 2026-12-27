/**
 * One-off corrections of loaded entity facts. Dry by default.
 *
 * Usage: bun src/scripts/correctEntityFacts.ts [--apply] [--out plan.json]
 *        [--allow-remote]
 * A change is made only where the stored value is still the planned one. The
 * plan file holds every old value; `--apply` writes one before it commits.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { CONFIG } from '../config/config.js'
import { applyCorrections } from '../libs/entity-facts/correct-apply.js'
import {
  type Correction,
  planCorrections,
} from '../libs/entity-facts/correct-plan.js'
import { assertLocalDatabase } from '../libs/wikidata-facts/args.js'

/** Saves the old values first, then writes the planned ones. */
export const applyWithUndo = async (
  db: Parameters<typeof applyCorrections>[0],
  plan: Correction[]
): Promise<void> => {
  const dir = '.cache/entity-corrections'
  await mkdir(dir, { recursive: true })
  const file = `${dir}/undo-${new Date().toISOString().replace(/\W/g, '-')}.json`
  await writeFile(file, JSON.stringify(plan), { flush: true })
  console.log(
    `applied: ${await applyCorrections(db, plan)}\nold values: ${file}`
  )
}

const main = async () => {
  const argv = process.argv.slice(2)
  const out = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : null
  const known = ['--apply', '--out', '--allow-remote', out]
  const wrong = argv.find((a) => !known.includes(a))
  if (wrong) throw new Error(`Unknown argument: ${wrong}`)
  assertLocalDatabase(CONFIG.DATABASE_URL, argv.includes('--allow-remote'))
  const { db, closeDb } = await import('../libs/db.js')
  try {
    const plan = await planCorrections(db)
    const counts: Record<string, number> = {}
    for (const c of plan) {
      const key = `${c.table}.${c.label} ${c.next === null ? 'removed' : 'changed'}`
      counts[key] = (counts[key] ?? 0) + 1
    }
    console.log(JSON.stringify(counts, null, 2))
    if (out) await writeFile(out, JSON.stringify(plan))
    if (!argv.includes('--apply')) return console.log('DRY RUN')
    await applyWithUndo(db, plan)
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
