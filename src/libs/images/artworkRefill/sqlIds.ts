/** `anime_external_ids`: write only over NULL or the known wrong number. */
import { whenTables } from '../foreignArtworkCleanup/sqlText.js'

const LOG = 'ingest.external_id_refill_added_20261226'
const ROWS = 'ingest.external_row_refill_added_20261226'
const PROVIDERS = ['tvdb', 'tmdb']

const writable = (p: string) =>
  `f.provider = '${p}' AND x.anime_id = f.anime_id
    AND (x.${p}_id IS NULL OR x.${p}_id = f.wrong_id)
    AND x.${p}_id IS DISTINCT FROM f.new_id`

const write = (p: string) => `INSERT INTO ${LOG}
  SELECT x.anime_id, '${p}', x.${p}_id, f.new_id, x.updated_at
  FROM public.anime_external_ids x, rf_ids f WHERE ${writable(p)}
  ON CONFLICT DO NOTHING;
UPDATE public.anime_external_ids x SET ${p}_id = f.new_id, updated_at = now()
  FROM rf_ids f WHERE ${writable(p)};`

export const refillIds = (values: string): string => `-- anime_external_ids
CREATE TEMP TABLE rf_ids (anime_id int, provider text, new_id int, wrong_id int) ON COMMIT DROP;
${values}
CREATE SCHEMA IF NOT EXISTS ingest;
CREATE TABLE IF NOT EXISTS ${LOG} (
  anime_id int NOT NULL, provider text NOT NULL, previous_id int,
  new_id int NOT NULL, previous_updated_at timestamp,
  PRIMARY KEY (anime_id, provider));
CREATE TABLE IF NOT EXISTS ${ROWS} (anime_id int PRIMARY KEY);
WITH created AS (
  INSERT INTO public.anime_external_ids (anime_id, created_at, updated_at)
  SELECT DISTINCT f.anime_id, now(), now() FROM rf_ids f
  JOIN public.anime a ON a.mal_id = f.anime_id
  ON CONFLICT (anime_id) DO NOTHING
  RETURNING anime_id)
INSERT INTO ${ROWS} SELECT anime_id FROM created ON CONFLICT DO NOTHING;
${PROVIDERS.map(write).join('\n')}`

export const undoRefillIds = (): string =>
  whenTables(
    [LOG, ROWS],
    [
      ...PROVIDERS.map(
        (p) => `UPDATE public.anime_external_ids x
  SET ${p}_id = b.previous_id, updated_at = b.previous_updated_at
  FROM ${LOG} b
  WHERE b.provider = '${p}' AND x.anime_id = b.anime_id AND x.${p}_id = b.new_id;`
      ),
      `DELETE FROM public.anime_external_ids x USING ${ROWS} r
  WHERE x.anime_id = r.anime_id AND x.tvdb_id IS NULL AND x.tmdb_id IS NULL
    AND x.kitsu_id IS NULL AND x.anilist_id IS NULL AND x.ann_id IS NULL
    AND x.anime_themes_slug IS NULL;`,
    ].join('\n')
  )
