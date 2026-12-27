/**
 * The load as SQL: fills only what is empty and writes down, in a journal
 * table, each thing it really added, so the undo takes back exactly that.
 */
import type { Row } from './resolve.js'
import { COLUMNS, JOURNAL, SAME, statements, text, who } from './sqlBase.js'
import { factLoads, idLoads, linkLoads, memberLoads } from './sqlRows.js'

const columnLoads = (rows: Row[]) =>
  Object.entries(COLUMNS).flatMap(([column, type]) =>
    statements(
      rows.flatMap((r) => {
        const value = r.record?.columns[column]
        return value === undefined ? [] : [[...who(r), text(value)]]
      }),
      'id, name, val',
      `UPDATE artist a SET ${column} = v.val::${type} FROM v
  WHERE ${SAME} AND a.${column} IS NULL RETURNING a.id, a.${column}::text AS val`,
      `SELECT id, 'column', '${column}', val FROM done`
    )
  )

const file = (body: string[]) =>
  [
    '\\set ON_ERROR_STOP on',
    'BEGIN;',
    'SET LOCAL standard_conforming_strings = on;',
    ...body,
    'COMMIT;',
    '',
  ].join('\n')

export const loadSql = (
  rows: Row[],
  members: { group: number; member: number }[]
): string =>
  file([
    `CREATE TABLE IF NOT EXISTS ${JOURNAL} (artist_id integer NOT NULL,
  target text NOT NULL, key text NOT NULL, value text NOT NULL,
  PRIMARY KEY (artist_id, target, key));`,
    ...columnLoads(rows),
    ...idLoads(rows),
    ...factLoads(rows),
    ...linkLoads(rows),
    ...memberLoads(members),
    `SELECT target, count(*) FROM ${JOURNAL} GROUP BY 1 ORDER BY 1;`,
  ])
