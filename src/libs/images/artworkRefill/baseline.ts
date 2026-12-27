/** Media and ids as they were before the refill; never overwritten. */
const MEDIA = 'ingest.anime_media_refill_baseline_20261226'
const IDS = 'ingest.external_id_refill_baseline_20261226'

export const BASELINE_TABLES = { media: MEDIA, ids: IDS }

export const baselineSql = `BEGIN;
CREATE SCHEMA IF NOT EXISTS ingest;
CREATE TABLE IF NOT EXISTS ${MEDIA} AS
  SELECT id, anime_id, media_type, source, src FROM public.anime_media;
CREATE TABLE IF NOT EXISTS ${IDS} AS
  SELECT * FROM public.anime_external_ids;
COMMIT;`
