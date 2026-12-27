/** SQL that carries the logos of one run to production, and reverts it. */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { LogoRow } from './run.js'
import { quote } from './undo.js'

export type ExportRow = LogoRow & { name: string }

const LEDGER = 'magazine_logos_load_ledger'
const START = `\\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '3s';`

const values = (r: ExportRow) =>
  `(${Math.trunc(r.magazineId)}, ${[r.name, r.src, r.license, r.licenseUrl, r.author, r.filePageUrl].map(quote).join(', ')})`

export const buildLoadSql = (rows: ExportRow[]): string => `${START}

DO $$ BEGIN
  IF to_regclass('public.magazine_media') IS NULL THEN
    RAISE EXCEPTION 'magazine logos load: magazine_media is missing; apply app migration 0059 first';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS ${LEDGER} (
  row_id integer PRIMARY KEY, magazine_id integer NOT NULL, src text NOT NULL
);
CREATE TEMP TABLE load_logos (magazine_id integer, name text, src text,
  license text, license_url text, author text, file_page_url text) ON COMMIT DROP;
INSERT INTO load_logos VALUES
${rows.map(values).join(',\n')};
CREATE TEMP TABLE load_result (applied bigint) ON COMMIT DROP;

-- Same magazine by id and name, and only while it has no logo.
WITH done AS (
  INSERT INTO magazine_media (magazine_id, media_type, src, size, source, priority,
    license, license_url, author, file_page_url)
  SELECT s.magazine_id, 'logo', s.src, NULL, 'wikimedia', 100,
    s.license, s.license_url, s.author, s.file_page_url
  FROM load_logos s JOIN magazine g ON g.mal_id = s.magazine_id AND g.name = s.name
  WHERE NOT EXISTS (SELECT 1 FROM magazine_media m
    WHERE m.magazine_id = s.magazine_id AND m.media_type = 'logo')
  ON CONFLICT (magazine_id, media_type, src) DO NOTHING
  RETURNING id, magazine_id, src
), logged AS (
  INSERT INTO ${LEDGER} SELECT id, magazine_id, src FROM done
)
INSERT INTO load_result SELECT count(*) FROM done;

SELECT (SELECT count(*) FROM load_logos) AS in_file, applied,
  (SELECT count(*) FROM load_logos) - applied AS skipped
FROM load_result;

COMMIT;
`

export const buildUndoSql = (): string => `${START}

-- Only the rows in the ledger, and only while they still hold what was written.
WITH done AS (
  DELETE FROM magazine_media m USING ${LEDGER} l
  WHERE m.id = l.row_id AND m.magazine_id = l.magazine_id AND m.src = l.src
  RETURNING m.id
)
DELETE FROM ${LEDGER} l USING done WHERE l.row_id = done.id;

SELECT count(*) AS left_in_place FROM ${LEDGER};
SELECT NOT EXISTS (SELECT 1 FROM ${LEDGER}) AS empty \\gset
\\if :empty
DROP TABLE ${LEDGER};
\\endif

COMMIT;
`

export const exportProduction = async (runDir: string, outDir: string) => {
  const rows = JSON.parse(
    await readFile(join(runDir, 'rows.json'), 'utf8')
  ) as ExportRow[]
  if (!rows.length) throw new Error('the run has no logos')
  await mkdir(outDir, { recursive: true })
  const files = { 'load.sql': buildLoadSql(rows), 'undo.sql': buildUndoSql() }
  const sums: string[] = []
  for (const [name, text] of Object.entries(files)) {
    await writeFile(join(outDir, name), text)
    sums.push(`${createHash('sha256').update(text).digest('hex')}  ${name}`)
  }
  await writeFile(join(outDir, 'SHA256SUMS'), `${sums.join('\n')}\n`)
  return { logos: rows.length, sums }
}
