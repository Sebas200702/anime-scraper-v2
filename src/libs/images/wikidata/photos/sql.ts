/**
 * The pictures as SQL: only for artists with none, journaled for the undo.
 * A picture that needs a credit goes in only where `artist_media` can hold
 * it (`license`, `license_url`, `author`, `file_page_url`).
 */
import { chunk } from '../../../../utils/chunk.js'
import type { Photo } from './find.js'

export const PHOTO_JOURNAL = 'wikidata_artist_photo_journal'

const text = (v: string | null) =>
  v === null ? 'NULL' : `'${v.replace(/'/g, "''")}'`

const CREDIT = 'license, license_url, author, file_page_url'

const insert = (photos: Photo[], credit: boolean) =>
  chunk(photos, 500).map(
    (batch) => `WITH v(id, name, src, ${CREDIT}) AS (VALUES
${batch
  .map(
    (p) =>
      `(${p.id}, ${[p.name, p.src, p.license, p.licenseUrl, p.author, p.filePageUrl].map(text).join(', ')})`
  )
  .join(',\n')}
),
done AS (
  INSERT INTO artist_media (artist_id, media_type, src, source, priority${credit ? `, ${CREDIT}` : ''})
  SELECT a.id, 'poster', v.src, 'wikidata', 50${credit ? ', v.license, v.license_url, v.author, v.file_page_url' : ''}
  FROM v JOIN artist a ON a.id = v.id AND a.name = v.name
    AND to_jsonb(a)->>'merged_into' IS NULL
  WHERE NOT EXISTS (SELECT 1 FROM artist_media m WHERE m.artist_id = a.id)
  RETURNING artist_id, src)
INSERT INTO ${PHOTO_JOURNAL} (artist_id, src)
SELECT artist_id, src FROM done ON CONFLICT DO NOTHING;`
  )

export const photoSql = (photos: Photo[]): string => {
  const open = photos.filter((p) => !p.needsCredit)
  const credited = photos.filter((p) => p.needsCredit)
  return [
    '\\set ON_ERROR_STOP on',
    'BEGIN;',
    'SET LOCAL standard_conforming_strings = on;',
    `CREATE TABLE IF NOT EXISTS ${PHOTO_JOURNAL} (artist_id integer NOT NULL,
  src text NOT NULL, PRIMARY KEY (artist_id, src));`,
    `SELECT count(*) = 4 AS has_credit FROM information_schema.columns
WHERE table_schema = current_schema() AND table_name = 'artist_media'
  AND column_name IN ('license', 'license_url', 'author', 'file_page_url') \\gset`,
    '\\if :has_credit',
    ...insert(open, true),
    ...insert(credited, true),
    '\\else',
    ...insert(open, false),
    `\\echo 'artist_media has no credit columns: ${credited.length} CC BY pictures not loaded'`,
    '\\endif',
    `SELECT count(*) AS pictures FROM ${PHOTO_JOURNAL};`,
    'COMMIT;',
    '',
  ].join('\n')
}

export const photoUndoSql = (): string =>
  [
    '\\set ON_ERROR_STOP on',
    'BEGIN;',
    `DELETE FROM artist_media m USING ${PHOTO_JOURNAL} j
  WHERE m.artist_id = j.artist_id AND m.src = j.src AND m.source = 'wikidata';`,
    `DROP TABLE ${PHOTO_JOURNAL};`,
    'COMMIT;',
    '',
  ].join('\n')
