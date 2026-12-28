/** Credits for pictures already stored, matched by their URL. */
import { chunk } from '../../../../utils/chunk.js'
import type { Credit } from './judge.js'
import type { CreditTable } from './store.js'

const JOURNAL = {
  staff_media: 'wikidata_staff_credit_journal',
  artist_media: 'wikidata_artist_credit_journal',
}
const COLUMNS = ['license', 'license_url', 'author', 'file_page_url']

const text = (v: string | null) =>
  v === null ? 'NULL' : `'${v.replace(/'/g, "''")}'`

const set = (value: (column: string) => string) =>
  COLUMNS.map((c) => `${c} = ${value(c)}`).join(', ')

const guard = (table: CreditTable) => `DO $$ BEGIN
  IF (SELECT count(*) FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = '${table}'
      AND column_name IN (${COLUMNS.map((c) => `'${c}'`).join(', ')})) <> 4 THEN
    RAISE EXCEPTION '${table} has no credit columns (${COLUMNS.join(', ')}): add them first';
  END IF;
END $$;`

export const creditSql = (
  table: CreditTable,
  rows: (Credit & { src: string })[]
): string =>
  [
    '\\set ON_ERROR_STOP on',
    'BEGIN;',
    'SET LOCAL standard_conforming_strings = on;',
    guard(table),
    `CREATE TABLE IF NOT EXISTS ${JOURNAL[table]} (id integer PRIMARY KEY);`,
    ...chunk(rows, 500).map(
      (batch) => `WITH v(src, ${COLUMNS.join(', ')}) AS (VALUES
${batch
  .map(
    (r) =>
      `(${[r.src, r.license, r.licenseUrl, r.author, r.filePageUrl].map(text).join(', ')})`
  )
  .join(',\n')}
),
done AS (
  UPDATE ${table} m SET ${set((c) => `v.${c}`)}
  FROM v WHERE m.src = v.src AND m.source = 'wikidata'
    AND ${COLUMNS.map((c) => `m.${c} IS NULL`).join(' AND ')}
  RETURNING m.id)
INSERT INTO ${JOURNAL[table]} SELECT id FROM done ON CONFLICT DO NOTHING;`
    ),
    `SELECT count(*) AS credited FROM ${JOURNAL[table]};`,
    'COMMIT;',
    '',
  ].join('\n')

export const creditUndoSql = (table: CreditTable): string =>
  [
    '\\set ON_ERROR_STOP on',
    'BEGIN;',
    `UPDATE ${table} m SET ${set(() => 'NULL')}
  FROM ${JOURNAL[table]} j WHERE m.id = j.id AND m.source = 'wikidata';`,
    `DROP TABLE ${JOURNAL[table]};`,
    'COMMIT;',
    '',
  ].join('\n')

export const staffCreditSql = (rows: (Credit & { src: string })[]) =>
  creditSql('staff_media', rows)
export const staffCreditUndoSql = () => creditUndoSql('staff_media')
