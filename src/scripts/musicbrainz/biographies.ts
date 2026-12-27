/**
 * Biographies of the confirmed artists of a run, from the English article of
 * their own Wikidata item: `biographies.jsonl`, `bios.sql`, `bios-undo.sql`.
 * Only the filtered text is written. Touches no database.
 *
 * Usage: bun src/scripts/musicbrainz/biographies.ts [--name full]
 */
import { existsSync } from 'node:fs'
import { appendFile, writeFile } from 'node:fs/promises'
import { leadOf } from '../../libs/musicbrainz/bio/prose.js'
import { bioSql, bioUndoSql } from '../../libs/musicbrainz/bio/sql.js'
import type { Biography } from '../../libs/musicbrainz/bio/sql.js'
import { articles } from '../../libs/musicbrainz/bio/wikipedia.js'
import type { Row } from '../../libs/musicbrainz/decide.js'
import { DIR, log, option, readRows } from './options.js'
import { politeGet } from './wikimedia.js'

export const writeBiographies = async (out: string, rows: Row[]) => {
  const owners = new Map<string, Row[]>()
  for (const row of rows) {
    const item = row.record?.wikidataId
    if (item) owners.set(item, [...(owners.get(item) ?? []), row])
  }
  // An item two of our rows resolve to is stored for neither.
  const single = new Map(
    [...owners].flatMap(([item, [row, ...more]]) =>
      row && more.length === 0 ? [[item, row] as const] : []
    )
  )

  // Each batch is written as it comes, so a stop loses nothing.
  const bios = `${out}/biographies.jsonl`
  const done = `${out}/biographies-done.txt`
  const found = existsSync(bios) ? await readRows<Biography>(bios) : []
  const asked = new Set(existsSync(done) ? await readRows<string>(done) : [])
  const open = [...single.keys()].filter((item) => !asked.has(item))
  const skipped: Record<string, number> = {}
  const write = async () => {
    await writeFile(`${out}/bios.sql`, bioSql(found))
    await writeFile(`${out}/bios-undo.sql`, bioUndoSql())
  }
  for await (const batch of articles(open, politeGet)) {
    for (const [item, article] of batch) {
      const row = single.get(item)
      if (!row || !article) continue
      const lead = leadOf(article.intro, article.title)
      if (!('about' in lead)) {
        skipped[lead.skipped] = (skipped[lead.skipped] ?? 0) + 1
        continue
      }
      const bio = {
        id: row.id,
        name: row.name,
        about: lead.about,
        url: article.url,
      }
      found.push(bio)
      await appendFile(bios, `${JSON.stringify(bio)}\n`)
    }
    // Item ids are JSON strings, one a line.
    await appendFile(done, batch.map(([i]) => `"${i}"\n`).join(''))
    await write()
    log(`biographies ${found.length}, items ${asked.size + batch.length}`)
    for (const [item] of batch) asked.add(item)
  }
  await write()
  log(
    `${found.length} biographies of ${single.size} items, skipped now ${JSON.stringify(skipped)}`
  )
}

if (import.meta.main) {
  const out = `${DIR}/${option('--name') ?? 'full'}`
  await writeBiographies(out, await readRows<Row>(`${out}/results.jsonl`))
}
