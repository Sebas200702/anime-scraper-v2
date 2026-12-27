/**
 * Who each artist is on MusicBrainz and what would be stored. Reads the local
 * database only; writes under `.cache/musicbrainz/<name>/`. Stop it at any
 * time: the same command goes on where it was.
 *
 * Usage: DATABASE_URL=... bun run artists:musicbrainz
 *        --all | --sample N [--seed text] | --id 10043,...  [--name dir]
 */
import { existsSync, readFileSync } from 'node:fs'
import { appendFile, writeFile } from 'node:fs/promises'
import { CONFIG } from '../../config/config.js'
import type { Row } from '../../libs/musicbrainz/resolve.js'
import { createDeps } from './deps.js'
import { drain } from './drain.js'
import { openDatabase } from './load.js'
import { tableOf, totalsOf } from './report.js'
import { openResults } from './results.js'

const DIR = '.cache/musicbrainz'

const option = (flag: string): string | undefined => {
  const at = process.argv.indexOf(flag)
  return at > 0 ? process.argv[at + 1] : undefined
}

/** Two runs would double the request rate. */
const lock = async (path: string) => {
  const pid = existsSync(path) ? Number(readFileSync(path, 'utf8')) : 0
  // After a reboot the number may belong to anything else.
  const cmd = `/proc/${pid}/cmdline`
  if (pid && existsSync(cmd) && readFileSync(cmd, 'utf8').includes('dryRun'))
    throw new Error(`Already running (pid ${pid})`)
  await writeFile(path, `${process.pid}`)
}

const main = async () => {
  const ids = (option('--id') ?? '').split(',').filter(Boolean).map(Number)
  const size = Number(option('--sample') ?? 0)
  const all = process.argv.includes('--all')
  if (!ids.length && !size && !all)
    throw new Error('Pass --all, --sample or --id')
  const name =
    option('--name') ?? (all ? 'full' : size ? `sample-${size}` : 'ids')
  const out = `${DIR}/${name}`
  const results = await openResults<Row>(`${out}/results.jsonl`)
  await lock(`${DIR}/run.pid`)
  const db = await openDatabase(CONFIG.DATABASE_URL)
  const artists = await (all
    ? db.all()
    : size
      ? db.sample(size, option('--seed') ?? 'mb-1')
      : db.byId(ids))
  await db.close()
  await drain(artists, createDeps(DIR), results, async (row) => {
    if (row.picture)
      await appendFile(
        `${out}/deezer-pictures.jsonl`,
        `${JSON.stringify(row.picture)}\n`
      )
    await results.add(row)
  })
  const totals = totalsOf(results.rows)
  await writeFile(`${out}/totals.json`, JSON.stringify(totals, null, 2))
  await writeFile(`${out}/report.md`, tableOf(results.rows))
  console.log(JSON.stringify(totals))
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
