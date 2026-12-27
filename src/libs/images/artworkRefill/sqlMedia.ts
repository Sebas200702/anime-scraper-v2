/** `anime_media`: add, remember what was added, drop replaced posters. */
import { whenTables } from '../foreignArtworkCleanup/sqlText.js'

const ADDED = 'ingest.anime_media_refill_added_20261226'
const REMOVED = 'ingest.anime_media_refill_removed_20261226'
const COLUMNS =
  'anime_id, media_type, src, size, source, priority, language, width, height'

export const refillMedia = (values: string): string => `-- anime_media
CREATE TEMP TABLE rf_media (anime_id int, media_type text, src text, size text, source text, priority int, language text, width int, height int) ON COMMIT DROP;
${values}
CREATE SCHEMA IF NOT EXISTS ingest;
CREATE TABLE IF NOT EXISTS ${ADDED} (
  anime_id int NOT NULL, media_type text NOT NULL, src text NOT NULL,
  PRIMARY KEY (anime_id, media_type, src));
WITH added AS (
  INSERT INTO public.anime_media (${COLUMNS})
  SELECT f.* FROM rf_media f JOIN public.anime a ON a.mal_id = f.anime_id
  WHERE NOT EXISTS (SELECT 1 FROM public.anime_media m
    WHERE m.anime_id = f.anime_id AND m.src = f.src)
  ON CONFLICT (anime_id, media_type, src) DO NOTHING
  RETURNING anime_id, media_type, src)
INSERT INTO ${ADDED} SELECT * FROM added ON CONFLICT DO NOTHING;`

/** A foreign poster goes only when the anime has another one. */
export const refillPosters = (values: string): string => `-- replaced posters
CREATE TEMP TABLE rf_poster (anime_id int, source text, src text) ON COMMIT DROP;
${values}
CREATE TABLE IF NOT EXISTS ${REMOVED} (LIKE public.anime_media);
CREATE UNIQUE INDEX IF NOT EXISTS anime_media_refill_removed_20261226_key
  ON ${REMOVED} (anime_id, media_type, src);
CREATE TEMP TABLE rf_poster_hit ON COMMIT DROP AS
  SELECT m.id FROM public.anime_media m
  JOIN rf_poster f ON f.anime_id = m.anime_id AND f.source = m.source
    AND f.src = m.src AND m.media_type = 'poster'
  WHERE EXISTS (SELECT 1 FROM public.anime_media o
    WHERE o.anime_id = m.anime_id AND o.media_type = 'poster'
      AND NOT EXISTS (SELECT 1 FROM rf_poster k
        WHERE k.anime_id = o.anime_id AND k.src = o.src));
INSERT INTO ${REMOVED}
  SELECT m.* FROM public.anime_media m JOIN rf_poster_hit h ON h.id = m.id
  ON CONFLICT DO NOTHING;
DELETE FROM public.anime_media m USING rf_poster_hit h WHERE m.id = h.id;`

export const undoRefillMedia = (): string =>
  [
    whenTables(
      [REMOVED],
      `INSERT INTO public.anime_media
  SELECT b.* FROM ${REMOVED} b
  WHERE EXISTS (SELECT 1 FROM public.anime a WHERE a.mal_id = b.anime_id)
  ON CONFLICT DO NOTHING;`
    ),
    whenTables(
      [ADDED],
      `DELETE FROM public.anime_media m USING ${ADDED} b
  WHERE m.anime_id = b.anime_id AND m.media_type = b.media_type
    AND m.src = b.src;`
    ),
  ].join('\n')
