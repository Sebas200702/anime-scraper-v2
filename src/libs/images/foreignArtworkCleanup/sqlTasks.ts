/**
 * Queue tasks that would hydrate a removed number again. A skipped one keeps the
 * `identity:` reason that `notIdentitySkip` never re-arms.
 */
import { SUFFIX, TAG } from './sqlText.js'

const BACKUP = `ingest.task_${SUFFIX}`

/** source, task type, provider, id key, anime key, entity prefix */
export const TASK_KINDS = [
  [
    'tvdbSeriesArtworks',
    'tvdb_series_artworks',
    'tvdb',
    'tvdb_id',
    'anime_id',
    'tvdb_artworks_',
  ],
  [
    'tvdbEpisodes',
    'tvdb_episodes_hydration',
    'tvdb',
    'tvdbId',
    'animeId',
    'tvdb_eps_',
  ],
  ['tmdb', 'tmdb_images_hydration', 'tmdb', 'tmdbId', 'animeId', 'tmdb_'],
] as const

const HOLDS = `t.source = k.source AND t.task_type = k.task_type
    AND t.payload->>k.anime_key = f.anime_id::text
    AND t.payload->>k.id_key = f.old_id::text`

export const cleanupTasks = (): string => {
  const kinds = TASK_KINDS.map((kind) => `('${kind.join("', '")}')`).join(
    ',\n  '
  )
  return `-- ingest.task
CREATE TEMP TABLE fa_kind (source text, task_type text, provider text, id_key text, anime_key text, prefix text) ON COMMIT DROP;
INSERT INTO fa_kind VALUES
  ${kinds};
DO ${TAG}
DECLARE r record;
BEGIN
IF to_regclass('ingest.task') IS NULL THEN RETURN; END IF;
CREATE TABLE IF NOT EXISTS ${BACKUP} (LIKE ingest.task);
CREATE UNIQUE INDEX IF NOT EXISTS task_${SUFFIX}_key ON ${BACKUP} (id);
INSERT INTO ${BACKUP}
  SELECT t.* FROM ingest.task t JOIN fa_kind k ON true JOIN fa_ids f ON f.provider = k.provider
  WHERE ${HOLDS}
  ON CONFLICT DO NOTHING;
-- Replaced id: re-arm. Episodes read the series endpoint only.
FOR r IN
  SELECT t.id, f.new_id, k.id_key, k.prefix
  FROM ingest.task t JOIN fa_kind k ON true JOIN fa_ids f ON f.provider = k.provider
  JOIN public.anime_external_ids x ON x.anime_id = f.anime_id
  WHERE ${HOLDS} AND f.new_id IS NOT NULL
    AND f.new_id = CASE f.provider WHEN 'tvdb' THEN x.tvdb_id ELSE x.tmdb_id END
    AND (k.task_type <> 'tvdb_episodes_hydration' OR f.new_kind = 'series')
  ORDER BY t.id
LOOP
  UPDATE ingest.task t
  SET entity_id = r.prefix || r.new_id,
      payload = jsonb_set(t.payload, ARRAY[r.id_key], to_jsonb(r.new_id)),
      status = 'pending', skip_reason = NULL, attempts = 0, last_error = NULL,
      leased_until = NULL, scheduled_at = now(), updated_at = now()
  WHERE t.id = r.id AND NOT EXISTS (
    SELECT 1 FROM ingest.task o
    WHERE o.source = t.source AND o.task_type = t.task_type
      AND o.entity_id = r.prefix || r.new_id AND o.id <> t.id);
END LOOP;
UPDATE ingest.task t
  SET status = 'skipped',
      skip_reason = 'identity:' || f.provider || ':foreign-artwork',
      payload = t.payload - k.id_key, leased_until = NULL, updated_at = now()
  FROM fa_kind k JOIN fa_ids f ON f.provider = k.provider
  WHERE ${HOLDS};
END
${TAG};`
}

export const undoTasks = (): string => `DO ${TAG}
BEGIN
IF to_regclass('${BACKUP}') IS NULL OR to_regclass('ingest.task') IS NULL THEN RETURN; END IF;
UPDATE ingest.task t
  SET entity_id = b.entity_id, payload = b.payload, status = b.status,
      skip_reason = b.skip_reason, attempts = b.attempts,
      last_error = b.last_error, leased_until = b.leased_until,
      scheduled_at = b.scheduled_at, updated_at = b.updated_at
  FROM ${BACKUP} b
  WHERE t.id = b.id AND NOT EXISTS (
    SELECT 1 FROM ingest.task o
    WHERE o.source = b.source AND o.task_type = b.task_type
      AND o.entity_id = b.entity_id AND o.id <> b.id);
END
${TAG};`
