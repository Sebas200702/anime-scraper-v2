/** SQL that carries the logos of the written runs to production, and reverts it. */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { EXCLUDED_STUDIOS } from './exclusions.js'
import { quote } from './undo.js'

export interface ExportRow {
  producerId: number
  name: string
  src: string
}

const LEDGER = 'studio_logos_load_ledger'
const START = `\\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '3s';`

/** Same studio, by MAL id and default title. */
const SAME = `t.producer_id = s.producer_id AND t.type = 'Default' AND t.title = s.name`

export const buildLoadSql = (rows: ExportRow[]): string => `${START}

CREATE TABLE IF NOT EXISTS ${LEDGER} (
  row_id integer PRIMARY KEY, producer_id integer NOT NULL, src text NOT NULL
);
CREATE TEMP TABLE load_logos (producer_id integer, name text, src text) ON COMMIT DROP;
INSERT INTO load_logos VALUES
${rows.map((r) => `(${Math.trunc(r.producerId)}, ${quote(r.name)}, ${quote(r.src)})`).join(',\n')};
CREATE TEMP TABLE load_result (applied bigint) ON COMMIT DROP;

-- Only for a studio that still has no logo there.
WITH done AS (
  INSERT INTO producer_media (producer_id, media_type, src, size, source, priority)
  SELECT s.producer_id, 'logo', s.src, NULL, 'tmdb', 100
  FROM load_logos s JOIN producer_title t ON ${SAME}
  WHERE NOT EXISTS (SELECT 1 FROM producer_media m
    WHERE m.producer_id = s.producer_id AND m.media_type = 'logo')
  ON CONFLICT (producer_id, media_type, src) DO NOTHING
  RETURNING id, producer_id, src
), logged AS (
  INSERT INTO ${LEDGER} SELECT id, producer_id, src FROM done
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
  DELETE FROM producer_media m USING ${LEDGER} l
  WHERE m.id = l.row_id AND m.producer_id = l.producer_id AND m.src = l.src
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

export const exportProduction = async (runDirs: string[], outDir: string) => {
  const rows: ExportRow[] = []
  for (const dir of runDirs) {
    const text = await readFile(join(dir, 'rows.json'), 'utf8')
    for (const r of JSON.parse(text) as ExportRow[])
      if (!EXCLUDED_STUDIOS.has(r.producerId)) rows.push(r)
  }
  if (!rows.length) throw new Error('the runs have no logos')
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
