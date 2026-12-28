/** Credits for staff pictures already stored, matched by their URL. */
import { chunk } from '../../../../utils/chunk.js'
import type { Credit } from './judge.js'

export const CREDIT_JOURNAL = 'wikidata_staff_credit_journal'
const COLUMNS = ['license', 'license_url', 'author', 'file_page_url']

const text = (v: string | null) =>
  v === null ? 'NULL' : `'${v.replace(/'/g, "''")}'`

const set = (value: (column: string) => string) =>
  COLUMNS.map((c) => `${c} = ${value(c)}`).join(', ')

const GUARD = `DO $$ BEGIN
  IF (SELECT count(*) FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'staff_media'
      AND column_name IN (${COLUMNS.map((c) => `'${c}'`).join(', ')})) <> 4 THEN
    RAISE EXCEPTION 'staff_media has no credit columns (${COLUMNS.join(', ')}): add them first';
  END IF;
END $$;`

export const staffCreditSql = (rows: (Credit & { src: string })[]): string =>
  [
    '\\set ON_ERROR_STOP on',
    'BEGIN;',
    'SET LOCAL standard_conforming_strings = on;',
    GUARD,
    `CREATE TABLE IF NOT EXISTS ${CREDIT_JOURNAL} (id integer PRIMARY KEY);`,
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
  UPDATE staff_media m SET ${set((c) => `v.${c}`)}
  FROM v WHERE m.src = v.src AND m.source = 'wikidata'
    AND ${COLUMNS.map((c) => `m.${c} IS NULL`).join(' AND ')}
  RETURNING m.id)
INSERT INTO ${CREDIT_JOURNAL} SELECT id FROM done ON CONFLICT DO NOTHING;`
    ),
    `SELECT count(*) AS credited FROM ${CREDIT_JOURNAL};`,
    'COMMIT;',
    '',
  ].join('\n')

export const staffCreditUndoSql = (): string =>
  [
    '\\set ON_ERROR_STOP on',
    'BEGIN;',
    `UPDATE staff_media m SET ${set(() => 'NULL')}
  FROM ${CREDIT_JOURNAL} j WHERE m.id = j.id AND m.source = 'wikidata';`,
    `DROP TABLE ${CREDIT_JOURNAL};`,
    'COMMIT;',
    '',
  ].join('\n')
