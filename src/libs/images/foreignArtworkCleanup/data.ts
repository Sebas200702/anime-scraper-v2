/** Read-only reads; rows already removed come back from the backup tables. */
import type { Client } from 'pg'
import type { EpisodeValues } from './episodes.js'
import type { StoredRow } from './select.js'
import { SUFFIX } from './sqlText.js'

const exists = async (client: Client, table: string) =>
  (await client.query('SELECT to_regclass($1) AS t', [table])).rows[0].t !==
  null

const MEDIA = `id, anime_id AS "animeId", media_type AS "mediaType", source, src`

/** Every `anime_media` row of the anime, as it was before any cleanup. */
export const readMedia = async (client: Client, animeIds: number[]) => {
  const backup = `ingest.anime_media_${SUFFIX}`
  const rows = new Map<number, StoredRow>()
  const tables = ['public.anime_media']
  if (await exists(client, backup)) tables.unshift(backup)
  for (const table of tables) {
    const result = await client.query<StoredRow>(
      `SELECT ${MEDIA} FROM ${table} WHERE anime_id = ANY($1)`,
      [animeIds]
    )
    for (const row of result.rows) rows.set(row.id, row)
  }
  return rows
}

export const readEpisodes = async (client: Client, animeId: number) => {
  const thumbs = `ingest.episode_media_${SUFFIX}`
  const titles = `ingest.episode_title_${SUFFIX}`
  const removedThumbs = (await exists(client, thumbs))
    ? `UNION SELECT number, media_type, source, src FROM ${thumbs} WHERE anime_id = $1`
    : ''
  const media = await client.query<{
    number: number
    mediaType: string
    source: string
    src: string
  }>(
    `SELECT number, media_type AS "mediaType", source, src FROM (
      SELECT e.number, m.media_type, m.source, m.src FROM episode_media m
      JOIN episode e ON e.id = m.episode_id
      WHERE e.anime_id = $1 AND m.source IN ('tvdb', 'anizip')
      ${removedThumbs}) x ORDER BY number, src`,
    [animeId]
  )
  const previous = new Map<number, string>()
  if (await exists(client, titles))
    for (const row of (
      await client.query(
        `SELECT number, previous_title FROM ${titles} WHERE anime_id = $1`,
        [animeId]
      )
    ).rows)
      previous.set(row.number, row.previous_title)
  const episodes = await client.query<Omit<EpisodeValues, 'thumbs'>>(
    'SELECT number, title, aired FROM episode WHERE anime_id = $1 ORDER BY number',
    [animeId]
  )
  return episodes.rows.map(
    (episode): EpisodeValues => ({
      ...episode,
      title: previous.get(episode.number) ?? episode.title,
      thumbs: media.rows
        .filter((m) => m.number === episode.number)
        .map(({ mediaType, source, src }) => ({ mediaType, source, src })),
    })
  )
}
