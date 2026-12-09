import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { miruroEpisode, miruroEpisodeSubtitle } from '../../schemas/miruro.js'
import type {
  MiruroEpisodeInsert,
  MiruroEpisodeRow,
  MiruroEpisodeSubtitleInsert,
  MiruroEpisodeSubtitleRow,
} from './miruro-types.js'

/**
 * Idempotent upsert of one `miruro_episode` row by the composite key
 * `(token, episodeNumber, audio, provider, serverName)` (S5). On conflict
 * only the capture data is refreshed — `sealedSrc`, `headers`, `format`,
 * `quality`, `priority`, `fetchedAt` — because the key defines which server
 * the row is and must not be overwritten between ingestions; the in-place
 * refresh mirrors the `upsertMiruroTitle` contract at server level. A
 * missing `fetchedAt` falls back to `new Date()`.
 *
 * `serverName` is nullable as a column (anidev shape) but the refresh key
 * requires it non-null: without a name there is no key and the upsert would
 * fail silently (NULLs are distinct in a Postgres unique index), so it is
 * rejected loudly instead.
 *
 * Takes the engine as a parameter (injection) so tests run against a
 * disposable database; the seed script passes the scraper pool.
 */
export const upsertMiruroEpisode = async <
  TSchema extends Record<string, unknown> = Record<string, never>,
>(
  database: NodePgDatabase<TSchema>,
  row: MiruroEpisodeInsert
): Promise<MiruroEpisodeRow> => {
  if (
    row.serverName === null ||
    row.serverName === undefined ||
    row.serverName === ''
  ) {
    throw new Error(
      'the miruro_episode row carries no serverName: without it the refresh key is ambiguous'
    )
  }
  const [stored] = await database
    .insert(miruroEpisode)
    .values(row)
    .onConflictDoUpdate({
      target: [
        miruroEpisode.token,
        miruroEpisode.episodeNumber,
        miruroEpisode.audio,
        miruroEpisode.provider,
        miruroEpisode.serverName,
      ],
      set: {
        format: row.format,
        quality: row.quality,
        headers: row.headers,
        sealedSrc: row.sealedSrc,
        priority: row.priority,
        fetchedAt: row.fetchedAt ?? new Date(),
      },
    })
    .returning()
  if (stored === undefined) {
    throw new Error('the miruro_episode upsert returned no row')
  }
  return stored
}

/**
 * Idempotent upsert of one `miruro_episode_subtitle` row by the composite
 * key `(token, episodeNumber, provider, language, src)` (S5). On conflict
 * only `fetchedAt` is refreshed: language+src are the payload and provider
 * is part of the identity (subtitles differ between providers). The `src`
 * carries the upstream URL verbatim (WEBVTT `.jpeg`/`.vtt`/`.srt`); anidev
 * normalizes it to text/vtt in its proxy.
 */
export const upsertMiruroEpisodeSubtitle = async <
  TSchema extends Record<string, unknown> = Record<string, never>,
>(
  database: NodePgDatabase<TSchema>,
  row: MiruroEpisodeSubtitleInsert
): Promise<MiruroEpisodeSubtitleRow> => {
  const [stored] = await database
    .insert(miruroEpisodeSubtitle)
    .values(row)
    .onConflictDoUpdate({
      target: [
        miruroEpisodeSubtitle.token,
        miruroEpisodeSubtitle.episodeNumber,
        miruroEpisodeSubtitle.provider,
        miruroEpisodeSubtitle.language,
        miruroEpisodeSubtitle.src,
      ],
      set: {
        fetchedAt: row.fetchedAt ?? new Date(),
      },
    })
    .returning()
  if (stored === undefined) {
    throw new Error('the miruro_episode_subtitle upsert returned no row')
  }
  return stored
}
