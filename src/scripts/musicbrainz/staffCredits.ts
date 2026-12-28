/**
 * Credits of the stored Wikidata staff pictures:
 * `.cache/musicbrainz/artists/{staff-credits.sql,staff-credits-undo.sql,
 * staff-credits-review.tsv}`. Reads the local database only.
 *
 * Usage: DATABASE_URL=... bun src/scripts/musicbrainz/staffCredits.ts
 */
import { mkdir, writeFile } from 'node:fs/promises'
import pg from 'pg'
import { CONFIG } from '../../config/config.js'
import { createCommonsPost } from '../../libs/images/wikidata/photos/commons.js'
import { fileInfos, fileOfSrc } from '../../libs/images/wikidata/photos/find.js'
import { creditOf, plain } from '../../libs/images/wikidata/photos/judge.js'
import {
  staffCreditSql,
  staffCreditUndoSql,
} from '../../libs/images/wikidata/photos/staffSql.js'
import { assertLocalDatabase } from '../../libs/wikidata-facts/args.js'
import { DIR, log } from './options.js'

const stored = async (url: string) => {
  assertLocalDatabase(url, false)
  const client = new pg.Client({
    connectionString: url,
    options: '-c default_transaction_read_only=on',
  })
  await client.connect()
  const { rows } = await client.query<{ staff_id: number; src: string }>(
    "SELECT staff_id, src FROM staff_media WHERE source = 'wikidata' ORDER BY 1"
  )
  await client.end()
  return rows
}

const main = async () => {
  const rows = await stored(CONFIG.DATABASE_URL)
  const files = rows.flatMap((r) => fileOfSrc(r.src) ?? [])
  const infos = await fileInfos([...new Set(files)], createCommonsPost())
  const credits = new Map<
    string,
    Parameters<typeof staffCreditSql>[0][number]
  >()
  const review = ['staff_id\treason\tlicence\tsrc']
  for (const { staff_id, src } of rows) {
    const info = infos.get(fileOfSrc(src) ?? '')
    const credit = info && creditOf(info)
    if (credit) credits.set(src, { src, ...credit })
    else {
      const licence = plain(info?.extmetadata?.LicenseShortName?.value, 40)
      const reason = info ? 'licence not free' : 'file missing'
      review.push([staff_id, reason, licence ?? '', src].join('\t'))
    }
  }
  const out = `${DIR}/artists`
  await mkdir(out, { recursive: true })
  await writeFile(
    `${out}/staff-credits.sql`,
    staffCreditSql([...credits.values()])
  )
  await writeFile(`${out}/staff-credits-undo.sql`, staffCreditUndoSql())
  await writeFile(`${out}/staff-credits-review.tsv`, `${review.join('\n')}\n`)
  const licences: Record<string, number> = {}
  for (const c of credits.values())
    licences[c.license] = (licences[c.license] ?? 0) + 1
  log(
    JSON.stringify({
      stored: rows.length,
      credited: credits.size,
      licences,
      review: review.length - 1,
    })
  )
}

if (import.meta.main) await main()
