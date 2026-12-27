/**
 * Who each artist is on MusicBrainz and what would be stored. Reads the local
 * database only and writes reports to `.cache/musicbrainz/`.
 *
 * Usage: DATABASE_URL=... bun run artists:musicbrainz
 *        [--id 10043,...] [--sample N] [--seed text] [--name report]
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { CONFIG } from '../../config/config.js'
import { transportGet } from '../../libs/images/music/http.js'
import { createJsonStore } from '../../libs/images/music/state.js'
import { createSparqlClient } from '../../libs/images/wikidata/client.js'
import { transportGet as sparqlGet } from '../../libs/images/wikidata/http.js'
import { createBrainzClient } from '../../libs/musicbrainz/client.js'
import { openDatabase } from './load.js'
import { planArtists } from './plan.js'
import { tableOf, totalsOf } from './report.js'

const DIR = '.cache/musicbrainz'

const option = (flag: string): string | undefined => {
  const at = process.argv.indexOf(flag)
  return at > 0 ? process.argv[at + 1] : undefined
}

const main = async () => {
  const ids = (option('--id') ?? '').split(',').filter(Boolean).map(Number)
  const size = Number(option('--sample') ?? 0)
  if (!ids.length && !size) throw new Error('Pass --id or --sample')
  const seed = option('--seed') ?? 'mb-1'
  const name = option('--name') ?? (ids.length ? 'ids' : `sample-${size}`)
  const db = await openDatabase(CONFIG.DATABASE_URL)
  const started = Date.now()
  try {
    const held = ids.length ? await db.byId(ids) : await db.sample(size, seed)
    const brainz = createBrainzClient({
      http: transportGet,
      store: createJsonStore(`${DIR}/answers`),
    })
    const sparql = createSparqlClient({
      http: sparqlGet,
      store: createJsonStore(`${DIR}/wikidata`),
      maxAttempts: 5,
      requireBindings: true,
    })
    const rows = await planArtists(
      held,
      brainz,
      sparql,
      await db.mbids(),
      console.log
    )
    const totals = totalsOf(rows)
    const population = await db.population()
    await mkdir(DIR, { recursive: true })
    await writeFile(
      `${DIR}/${name}.json`,
      JSON.stringify({ seed, population, totals, rows }, null, 1)
    )
    await writeFile(`${DIR}/${name}.md`, tableOf(rows))
    console.log(JSON.stringify({ population, totals }, null, 2))
    console.log(
      `DRY RUN. requests: ${JSON.stringify(brainz.stats)}, seconds: ${Math.round((Date.now() - started) / 1000)}, report: ${DIR}/${name}.md`
    )
  } finally {
    await db.close()
  }
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
