/** Writes `load.sql` and `undo.sql` from rows. Touches no database. */
import { writeFile } from 'node:fs/promises'
import type { Row } from '../../libs/musicbrainz/decide.js'
import { loadSql } from '../../libs/musicbrainz/sql.js'
import { undoSql } from '../../libs/musicbrainz/undoSql.js'
import { membersOf, tableOf, totalsOf } from './report.js'

/** Everything a pass leaves: rows, totals, table and the load SQL. */
export const writeRun = async (out: string, rows: Row[]) => {
  const jsonl = (list: unknown[]) =>
    list.map((r) => `${JSON.stringify(r)}\n`).join('')
  const totals = totalsOf(rows)
  await writeFile(`${out}/results.jsonl`, jsonl(rows))
  await writeFile(
    `${out}/deezer-pictures.jsonl`,
    jsonl(rows.flatMap((r) => (r.picture ? [r.picture] : [])))
  )
  await writeFile(`${out}/totals.json`, JSON.stringify(totals, null, 2))
  await writeFile(`${out}/report.md`, tableOf(rows))
  await writeFile(`${out}/load.sql`, loadSql(rows, membersOf(rows)))
  await writeFile(`${out}/undo.sql`, undoSql())
  return totals
}
