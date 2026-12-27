import { once } from 'node:events'
/**
 * Builds the small index of the published MusicBrainz dumps for our artists:
 * `.cache/musicbrainz/index/{artists,credits}.jsonl`. No network.
 *
 * Usage: DATABASE_URL=... bun src/scripts/musicbrainz/indexDumps.ts
 *        [--dumps dir] [--id 1,2,...]
 */
import { createWriteStream } from 'node:fs'
import { mkdir, readdir, rename } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { CONFIG } from '../../config/config.js'
import { csvFields } from '../../libs/musicbrainz/dump/csv.js'
import {
  keptArtist,
  keptCredits,
  wantedOf,
} from '../../libs/musicbrainz/dump/filter.js'
import { memberLines } from '../../libs/musicbrainz/dump/lines.js'
import { openDatabase } from './load.js'
import { INDEX_DIR, option } from './options.js'

const writer = (path: string) => {
  const out = createWriteStream(`${path}.part`)
  return {
    add: async (row: unknown) => {
      if (!out.write(`${JSON.stringify(row)}\n`)) await once(out, 'drain')
    },
    done: async () => {
      out.end()
      await once(out, 'finish')
      await rename(`${path}.part`, path)
    },
  }
}

const main = async () => {
  const dumps =
    option('--dumps') ?? join(homedir(), '.cache/anidev/musicbrainz-dumps')
  const ids = (option('--id') ?? '').split(',').filter(Boolean).map(Number)
  const db = await openDatabase(CONFIG.DATABASE_URL)
  const ours = [...(await db.all()), ...(ids.length ? await db.byId(ids) : [])]
  await db.close()
  const wanted = wantedOf(ours)
  await mkdir(INDEX_DIR, { recursive: true })

  const kept = new Set<string>()
  const artists = writer(`${INDEX_DIR}/artists.jsonl`)
  let seen = 0
  for await (const line of memberLines(
    join(dumps, 'artist.tar.xz'),
    'mbdump/artist'
  )) {
    if (++seen % 500_000 === 0) console.log(`artists read ${seen}`)
    const artist = keptArtist(line, wanted)
    if (!artist) continue
    kept.add(artist.id)
    await artists.add(artist)
  }
  await artists.done()
  console.log(`artists: ${kept.size} of ${seen} kept`)

  const archive = (await readdir(dumps)).find((f) => f.endsWith('.tar.zst'))
  if (!archive) throw new Error('No canonical dump')
  const credits = writer(`${INDEX_DIR}/credits.jsonl`)
  let columns: { ids: number; title: number } | undefined
  let rows = 0
  let found = 0
  for await (const line of memberLines(
    join(dumps, archive),
    '*/canonical_musicbrainz_data.csv'
  )) {
    if (!columns) {
      const head = csvFields(line)
      columns = {
        ids: head.indexOf('artist_mbids'),
        title: head.indexOf('recording_name'),
      }
      if (columns.ids < 0 || columns.title < 0)
        throw new Error(`Unexpected header: ${line}`)
      continue
    }
    if (++rows % 5_000_000 === 0) console.log(`recordings read ${rows}`)
    for (const credit of keptCredits(line, columns, kept, wanted)) {
      found++
      await credits.add(credit)
    }
  }
  await credits.done()
  console.log(`credits: ${found} of ${rows} rows kept`)
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
