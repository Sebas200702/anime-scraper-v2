/**
 * Writes `load.sql` and `undo.sql` from the rows of a run. Touches no
 * database.
 *
 * Usage: bun src/scripts/musicbrainz/writeSql.ts [--name full]
 */
import { writeFile } from 'node:fs/promises'
import type { Row } from '../../libs/musicbrainz/resolve.js'
import { loadSql } from '../../libs/musicbrainz/sql.js'
import { undoSql } from '../../libs/musicbrainz/undoSql.js'
import { DIR, option } from './options.js'
import { membersOf } from './report.js'
import { openResults } from './results.js'

const main = async () => {
  const out = `${DIR}/${option('--name') ?? 'full'}`
  const { rows } = await openResults<Row>(`${out}/results.jsonl`)
  await writeFile(`${out}/load.sql`, loadSql(rows, membersOf(rows)))
  await writeFile(`${out}/undo.sql`, undoSql())
  console.log(`${out}/load.sql and undo.sql from ${rows.length} rows`)
}

if (import.meta.main) await main()
