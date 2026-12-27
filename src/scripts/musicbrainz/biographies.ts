/**
 * Biographies of the confirmed artists of a run, from the English article of
 * their own Wikidata item: `biographies.jsonl`, `bios.sql`, `bios-undo.sql`.
 * Only the filtered text is written. Touches no database.
 *
 * Usage: bun src/scripts/musicbrainz/biographies.ts [--name full]
 */
import { writeFile } from 'node:fs/promises'
import { transportGet } from '../../libs/images/music/http.js'
import { leadOf } from '../../libs/musicbrainz/bio/prose.js'
import { bioSql, bioUndoSql } from '../../libs/musicbrainz/bio/sql.js'
import type { Biography } from '../../libs/musicbrainz/bio/sql.js'
import { articles } from '../../libs/musicbrainz/bio/wikipedia.js'
import type { Row } from '../../libs/musicbrainz/decide.js'
import { DIR, option, readRows } from './options.js'

const GAP_MS = 1_000
const MAX_TRIES = 6

const get = async (url: string): Promise<unknown> => {
  for (let tries = 1; ; tries++) {
    await Bun.sleep(GAP_MS)
    const res = await transportGet(url, {
      headers: { 'user-agent': 'music-metadata-fetch/1.0' },
    })
    const body = res.status === 200 ? JSON.parse(res.text) : null
    // `maxlag` answers 200 with an error when the servers are behind.
    if (body && !body.error) return body
    if (tries >= MAX_TRIES)
      throw new Error(`${new URL(url).host} answered ${res.status}`)
    await Bun.sleep(5_000 * 2 ** (tries - 1))
  }
}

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

  const found: Biography[] = []
  let withArticle = 0
  const skipped: Record<string, number> = {}
  for await (const batch of articles([...single.keys()], get)) {
    for (const [item, article] of batch) {
      const row = single.get(item)
      if (!row || !article) continue
      withArticle++
      const lead = leadOf(article.intro)
      if ('about' in lead)
        found.push({
          id: row.id,
          name: row.name,
          about: lead.about,
          url: article.url,
        })
      else skipped[lead.skipped] = (skipped[lead.skipped] ?? 0) + 1
    }
    console.log(`biographies ${found.length}, articles ${withArticle}`)
  }
  await writeFile(
    `${out}/biographies.jsonl`,
    found.map((b) => `${JSON.stringify(b)}\n`).join('')
  )
  await writeFile(`${out}/bios.sql`, bioSql(found))
  await writeFile(`${out}/bios-undo.sql`, bioUndoSql())
  console.log(
    `${single.size} items, ${withArticle} with an article, ${found.length} biographies, skipped ${JSON.stringify(skipped)}`
  )
}

if (import.meta.main) {
  const out = `${DIR}/${option('--name') ?? 'full'}`
  await writeBiographies(out, await readRows<Row>(`${out}/results.jsonl`))
}
