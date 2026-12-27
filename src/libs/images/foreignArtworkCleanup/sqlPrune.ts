/**
 * After an undo, drops the backup entries whose value is back in place, so the
 * backups describe only what the next cleanup removes. Anything that could not
 * be restored stays.
 */
import { SUFFIX, whenTables } from './sqlText.js'

const table = (name: string) => `ingest.${name}_${SUFFIX}`

const prune = (name: string, using: string, where: string, also: string[]) =>
  whenTables(
    [table(name), ...also],
    `DELETE FROM ${table(name)} b USING ${using} WHERE ${where};`
  )

export const pruneRestored = (): string =>
  [
    prune('anime_media', 'public.anime_media m', 'm.id = b.id', []),
    prune(
      'anime_media_hash',
      'public.anime_media_hash m',
      'm.media_id = b.media_id',
      ['public.anime_media_hash']
    ),
    ...['tvdb', 'tmdb'].map((provider) =>
      prune(
        'external_id',
        'public.anime_external_ids x',
        `b.provider = '${provider}' AND x.anime_id = b.anime_id AND x.${provider}_id = b.previous_id`,
        []
      )
    ),
    prune(
      'task',
      'ingest.task t',
      't.id = b.id AND t.payload = b.payload AND t.status = b.status',
      ['ingest.task']
    ),
    prune('episode_media', 'public.episode_media m', 'm.id = b.id', []),
    prune(
      'episode_title',
      'public.episode e',
      'e.anime_id = b.anime_id AND e.number = b.number AND e.title = b.previous_title',
      []
    ),
  ].join('\n')
