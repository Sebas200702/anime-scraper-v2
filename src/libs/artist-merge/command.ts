/** The merge command, with what it reads from outside handed in. */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import type { Plan } from '../../types/artistMerge.js'
import type { SparqlClient } from '../images/wikidata/client.js'
import { applyPlan } from './apply.js'
import { openJournal, readJournal } from './journal.js'
import { loadNames, loadRows } from './load.js'
import type { MergeDb } from './ops.js'
import { buildPlan } from './plan.js'
import { createChecks } from './recheck.js'
import { findHidden, sweep } from './sweep.js'
import { type ThemesPage, themesEntry } from './themes.js'
import { undoRun } from './undo.js'

export const HELP = `Merges duplicate artists. Dry by default.

  bun src/scripts/mergeArtists.ts                    plan only
      --plan-out f.json                              and save it
  bun src/scripts/mergeArtists.ts --apply            merge, then sweep
      --plan f.json                                  a saved plan
  bun src/scripts/mergeArtists.ts --sweep [--apply]  only move the credits
      an ingest left on hidden rows
  bun src/scripts/mergeArtists.ts --undo file.jsonl  revert one run

Stop the scraper workers first. This script cannot check it: workers hold no
lock and no name in the database. An ingest that was running may still credit
a hidden row afterwards; run --sweep --apply once it has ended.

Every run that writes has its own undo file. Undo the newest one first. What
was written after the merge is left as it is and listed.`

export interface Deps {
  db: MergeDb
  pages: ThemesPage[]
  client: Pick<SparqlClient, 'query'>
  outDir: string
  log: (text: string) => void
  /** Runs inside each transaction, before its commit. */
  onIntent?: () => Promise<void>
}

const FLAGS = ['--apply', '--sweep', '--help', '--allow-remote']
const FILES = ['--plan', '--plan-out', '--undo']

const parse = (argv: string[]) => {
  const files: Record<string, string> = {}
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i]!
    if (FLAGS.includes(name)) continue
    if (!FILES.includes(name)) throw new Error(`Unknown argument: ${name}`)
    const value = argv[++i]
    if (!value || value.startsWith('--'))
      throw new Error(`${name} needs a file`)
    files[name] = value
  }
  return files
}

const writing = async <T>(
  outDir: string,
  run: (journal: Awaited<ReturnType<typeof openJournal>>) => Promise<T>
) => {
  await mkdir(outDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/\W/g, '-')
  const undoFile = `${outDir}/undo-${stamp}-${process.hrtime.bigint()}.jsonl`
  const journal = await openJournal(undoFile)
  try {
    return { result: await run(journal), undoFile }
  } finally {
    await journal.close()
  }
}

const count = (plan: Plan, source: string) => {
  const groups = plan.merges.filter((g) => g.source === source)
  const rows = groups.reduce((n, g) => n + g.drop.length, 0)
  return `${groups.length} groups, ${rows} rows`
}

export const runMergeArtists = async (argv: string[], deps: Deps) => {
  const { db, log } = deps
  const files = parse(argv)
  const apply = argv.includes('--apply')
  if (argv.includes('--help')) {
    log(HELP)
    return {}
  }
  if (files['--undo']) {
    const undo = await undoRun(db, await readJournal(files['--undo']))
    log(JSON.stringify(undo, null, 2))
    return { undo }
  }
  if (argv.includes('--sweep')) {
    const hidden = (await findHidden(db)).length
    log(`hidden rows with credits: ${hidden}`)
    if (!apply) return { hidden }
    const run = await writing(deps.outDir, (j) => sweep(db, j))
    log(`swept: ${run.result}\nundo: ${run.undoFile}`)
    return { hidden, swept: run.result, undoFile: run.undoFile }
  }
  const themes = deps.pages.map(themesEntry)
  const names = await loadNames(db, deps.pages, themes, deps.client)
  const plan: Plan = files['--plan']
    ? JSON.parse(await readFile(files['--plan'], 'utf8'))
    : buildPlan(await loadRows(db, names), themes)
  if (files['--plan-out'])
    await writeFile(files['--plan-out'], JSON.stringify(plan, null, 1))
  log(
    JSON.stringify(
      {
        evidence: count(plan, 'evidence'),
        nameOnly: count(plan, 'name_only'),
        collabs: plan.collabs.length,
        members: plan.members.length,
        unlinks: plan.unlinks?.length ?? 0,
        doubts: plan.doubts.length,
      },
      null,
      2
    )
  )
  if (!apply) {
    log('DRY RUN')
    return { plan }
  }
  const run = await writing(deps.outDir, async (journal) => {
    const report = await applyPlan(
      db,
      // Name-only groups are reported, not merged, until the user decides.
      { ...plan, merges: plan.merges.filter((g) => g.source === 'evidence') },
      journal,
      createChecks(names, themes),
      deps.onIntent
    )
    return { ...report, swept: await sweep(db, journal) }
  })
  log(`${JSON.stringify(run.result, null, 2)}\nundo: ${run.undoFile}`)
  return { plan, report: run.result, undoFile: run.undoFile }
}
