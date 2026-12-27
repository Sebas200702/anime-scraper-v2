/** Shared by the load and undo SQL. */
import { chunk } from '../../utils/chunk.js'
import type { Row } from './resolve.js'

export const JOURNAL = 'musicbrainz_load_journal'

export const text = (v: unknown) =>
  v === null || v === undefined ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`

export const COLUMNS = {
  kind: 'text',
  country: 'text',
  birthday: 'text',
  death_date: 'text',
  name_native: 'text',
  active_from: 'int',
  active_to: 'int',
  formed_date: 'date',
  formed_precision: 'text',
} as const

/** One statement per batch; `done` rows are what gets journaled. */
export const statements = (
  rows: string[][],
  names: string,
  done: string,
  journal: string
): string[] =>
  chunk(rows, 500).map(
    (batch) =>
      `WITH v(${names}) AS (VALUES\n${batch.map((r) => `(${r.join(', ')})`).join(',\n')}\n),
done AS (${done})
INSERT INTO ${JOURNAL} (artist_id, target, key, value)
${journal}
ON CONFLICT DO NOTHING;`
  )

/** The row is the artist it was made for: same id and same name. */
export const SAME =
  'a.id = v.id::int AND a.name = v.name AND a.merged_into IS NULL'

export const who = (r: Row) => [`${r.id}`, text(r.name)]
