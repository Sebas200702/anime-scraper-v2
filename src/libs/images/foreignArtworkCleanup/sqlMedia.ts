/** `anime_media` rows: backup, delete, restore. */
import { SUFFIX, insertValues, whenTables } from './sqlText.js'
import type { MediaKey } from './types.js'

const BACKUP = `ingest.anime_media_${SUFFIX}`
const HASH = `ingest.anime_media_hash_${SUFFIX}`

export const cleanupMedia = (media: readonly MediaKey[]): string => {
  const values = media.map((m) => [m.animeId, m.mediaType, m.source, m.src])
  return `-- anime_media
CREATE TEMP TABLE fa_media (anime_id int, media_type text, source text, src text) ON COMMIT DROP;
${insertValues('fa_media', values)}
CREATE TEMP TABLE fa_hit ON COMMIT DROP AS
  SELECT DISTINCT m.id FROM public.anime_media m
  JOIN fa_media f ON f.anime_id = m.anime_id AND f.media_type = m.media_type
    AND f.src = m.src AND f.source = m.source;
CREATE UNIQUE INDEX ON fa_hit (id);
ANALYZE fa_hit;
-- No anime loses its last poster.
DELETE FROM fa_hit h USING public.anime_media m
  WHERE h.id = m.id AND m.media_type = 'poster' AND NOT EXISTS (
    SELECT 1 FROM public.anime_media o
    WHERE o.anime_id = m.anime_id AND o.media_type = 'poster'
      AND NOT EXISTS (SELECT 1 FROM fa_hit k WHERE k.id = o.id));

CREATE SCHEMA IF NOT EXISTS ingest;
CREATE TABLE IF NOT EXISTS ${BACKUP} (LIKE public.anime_media);
CREATE UNIQUE INDEX IF NOT EXISTS anime_media_${SUFFIX}_key
  ON ${BACKUP} (anime_id, media_type, src);
INSERT INTO ${BACKUP}
  SELECT m.* FROM public.anime_media m JOIN fa_hit h ON h.id = m.id
  ON CONFLICT DO NOTHING;
${whenTables(
  ['public.anime_media_hash'],
  `CREATE TABLE IF NOT EXISTS ${HASH} (LIKE public.anime_media_hash);
CREATE UNIQUE INDEX IF NOT EXISTS anime_media_hash_${SUFFIX}_key ON ${HASH} (media_id);
INSERT INTO ${HASH}
  SELECT x.* FROM public.anime_media_hash x JOIN fa_hit h ON h.id = x.media_id
  ON CONFLICT DO NOTHING;`
)}
DELETE FROM public.anime_media m USING fa_hit h WHERE m.id = h.id;`
}

export const undoMedia = (): string =>
  [
    whenTables(
      [BACKUP],
      `INSERT INTO public.anime_media
  SELECT b.* FROM ${BACKUP} b
  WHERE EXISTS (SELECT 1 FROM public.anime a WHERE a.mal_id = b.anime_id)
  ON CONFLICT DO NOTHING;`
    ),
    whenTables(
      [HASH, 'public.anime_media_hash'],
      `INSERT INTO public.anime_media_hash
  SELECT b.* FROM ${HASH} b
  WHERE EXISTS (SELECT 1 FROM public.anime_media m WHERE m.id = b.media_id)
  ON CONFLICT DO NOTHING;`
    ),
  ].join('\n')
