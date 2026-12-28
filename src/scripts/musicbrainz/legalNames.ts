/**
 * Counts the "Legal name" aliases the dump holds for the confirmed artists of
 * a run, and takes any of them out of the aliases to load. The names stay in
 * memory: only counts are printed.
 *
 * Usage: bun src/scripts/musicbrainz/legalNames.ts [--name full]
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fold } from '../../libs/artist-merge/names.js'
import type { Row } from '../../libs/musicbrainz/decide.js'
import { memberLines } from '../../libs/musicbrainz/dump/lines.js'
import { DIR, option, readRows } from './options.js'
import { writeRun } from './writeSql.js'

const main = async () => {
  const out = `${DIR}/${option('--name') ?? 'full'}`
  const rows = await readRows<Row>(`${out}/results.jsonl`)
  const owners = new Map<string, Row[]>()
  for (const row of rows) {
    const id = row.record?.musicbrainzId
    if (id) owners.set(id, [...(owners.get(id) ?? []), row])
  }
  const dump = join(
    option('--dumps') ?? join(homedir(), '.cache/anidev/musicbrainz-dumps'),
    'artist.tar.xz'
  )
  let held = 0
  let artists = 0
  let removed = 0
  for await (const line of memberLines(dump, 'mbdump/artist')) {
    if (!line.includes('"Legal name"')) continue
    const artist = JSON.parse(line)
    const ours = owners.get(artist.id)
    if (!ours) continue
    const legal = new Set<string>(
      artist.aliases
        .filter((a: { type?: string }) => a.type === 'Legal name')
        .map((a: { name: string }) => fold(a.name))
    )
    artists++
    held += legal.size
    for (const { record, wikidataFacts, id } of ours) {
      if (!record) continue
      const before = record.aliases.length + wikidataFacts.length
      record.aliases = record.aliases.filter((a) => !legal.has(fold(a)))
      const facts = wikidataFacts.filter(
        (f) => f.kind !== 'alias' || !legal.has(fold(f.value))
      )
      wikidataFacts.splice(0, wikidataFacts.length, ...facts)
      const gone = before - record.aliases.length - facts.length
      if (gone) console.log(`artist ${id}: ${gone} also listed otherwise`)
      removed += gone
    }
  }
  await writeRun(out, rows)
  console.log(
    `legal names: ${held} of ${artists} artists never read into a row, ${removed} more removed as copies`
  )
}

if (import.meta.main) await main()
