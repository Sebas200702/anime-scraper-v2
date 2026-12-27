/** `anime_external_ids`: only a column still holding the audited value. */
import { SUFFIX, insertValues, whenTables } from './sqlText.js'
import type { IdChange } from './types.js'

const BACKUP = `ingest.external_id_${SUFFIX}`

export const idTable = (ids: readonly IdChange[]): string => {
  const values = ids.map((c) => [
    c.animeId,
    c.provider,
    c.oldId,
    c.newId,
    c.newKind,
    c.stored,
  ])
  return `-- provider numbers judged foreign
CREATE TEMP TABLE fa_ids (anime_id int, provider text, old_id int, new_id int, new_kind text, stored boolean) ON COMMIT DROP;
${insertValues('fa_ids', values)}`
}

const PROVIDERS = ['tvdb', 'tmdb']

const backupIds = (p: string) => `INSERT INTO ${BACKUP}
  SELECT x.anime_id, '${p}', x.${p}_id, f.new_id, x.updated_at
  FROM public.anime_external_ids x JOIN fa_ids f ON f.anime_id = x.anime_id
  WHERE f.stored AND f.provider = '${p}' AND x.${p}_id = f.old_id
  ON CONFLICT DO NOTHING;`

const updateIds = (p: string) =>
  `UPDATE public.anime_external_ids x SET ${p}_id = f.new_id, updated_at = now()
  FROM fa_ids f
  WHERE f.stored AND f.provider = '${p}' AND x.anime_id = f.anime_id
    AND x.${p}_id = f.old_id;`

export const cleanupIds = (): string => `-- anime_external_ids
CREATE TABLE IF NOT EXISTS ${BACKUP} (
  anime_id int NOT NULL, provider text NOT NULL, previous_id int NOT NULL,
  new_id int, previous_updated_at timestamp,
  PRIMARY KEY (anime_id, provider));
-- Both backups before any update, so \`updated_at\` is the original one.
${PROVIDERS.map(backupIds).join('\n')}
${PROVIDERS.map(updateIds).join('\n')}`

export const undoIds = (): string =>
  whenTables(
    [BACKUP],
    PROVIDERS.map(
      (p) => `UPDATE public.anime_external_ids x
  SET ${p}_id = b.previous_id, updated_at = b.previous_updated_at
  FROM ${BACKUP} b
  WHERE b.provider = '${p}' AND x.anime_id = b.anime_id
    AND x.${p}_id IS NOT DISTINCT FROM b.new_id;`
    ).join('\n')
  )
