/**
 * Who each artist is on MusicBrainz and what would be stored, in passes: the
 * dump index alone, Wikidata, then a store for the song that is missing. Reads
 * the local database only; writes under `.cache/musicbrainz/<name>/`, again
 * after each pass. Every answer is cached: run it again to go on.
 *
 * Usage: DATABASE_URL=... bun run artists:musicbrainz
 *        --all | --sample N [--seed text] | --id 10043,...  [--name dir]
 *        [--local]  stop after the first pass
 */
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { CONFIG } from '../../config/config.js'
import { writeBiographies } from './biographies.js'
import { createServices, createSource } from './deps.js'
import { openDatabase } from './load.js'
import { DIR, log, option } from './options.js'
import { localPass, wikidataPass } from './passes.js'
import { picturePass } from './pictures.js'
import { applePass, deezerPass, linkedPass, openOnes } from './storePasses.js'
import { writeRun } from './writeSql.js'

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
  await mkdir(out, { recursive: true })
  await lock(`${DIR}/run.pid`)
  const db = await openDatabase(CONFIG.DATABASE_URL)
  const list = await (all
    ? db.all()
    : size
      ? db.sample(size, option('--seed') ?? 'mb-1')
      : db.byId(ids))
  await db.close()
  const artists = new Map(list.map((a) => [a.id, a]))

  const source = await createSource()
  let rows = await localPass(list, source)
  const save = async (pass: string) => {
    const totals = await writeRun(out, rows)
    log(`${pass}: ${JSON.stringify(totals)}`)
  }
  await save('pass 1, index only')
  log(`one namesake without our song: ${openOnes(rows, artists).length}`)
  if (process.argv.includes('--local')) return

  const { sparql, stores } = createServices()
  rows = await wikidataPass(rows, artists, source, sparql)
  await save('pass 2, wikidata')

  /** Rows a store confirmed are filled like the rest. */
  const refill = async (pass: string) => {
    rows = await wikidataPass(rows, artists, source, sparql)
    await save(pass)
  }
  await deezerPass(openOnes(rows, artists), stores, source)
  await refill('pass 3, deezer')
  await writeBiographies(out, rows)
  await picturePass(rows, artists, stores)
  await save('pictures')

  await linkedPass(openOnes(rows, artists), stores, source)
  await refill('apple, linked tracks')
  await applePass(openOnes(rows, artists), stores, source, () =>
    refill('apple, search')
  )
  await refill('apple, search')
  await writeBiographies(out, rows)
  log('finished')
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
