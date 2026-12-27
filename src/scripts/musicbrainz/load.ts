/** Read-only look at the local database: the artists to identify. */
import pg from 'pg'
import type { Artist } from '../../libs/musicbrainz/resolve.js'
import { assertLocalDatabase } from '../../libs/wikidata-facts/args.js'

const SELECT = `SELECT a.id, a.name, to_jsonb(a) AS current,
  array(SELECT m.title FROM music_artist x JOIN music m ON m.id = x.music_id
    WHERE x.artist_id = a.id AND m.title IS NOT NULL ORDER BY m.id) AS songs,
  coalesce((SELECT json_agg(json_build_object(
      'id', s.external_id, 'country', s.country) ORDER BY s.music_id)
    FROM music_artist x JOIN music_stream s ON s.music_id = x.music_id
    WHERE x.artist_id = a.id AND s.provider = 'apple'
      AND s.external_id ~ '^[0-9]+$'), '[]') AS "appleIds",
  array(SELECT DISTINCT extract(year FROM n.aired_from)::int
    FROM music_artist x JOIN anime_music am ON am.music_id = x.music_id
    JOIN anime n ON n.mal_id = am.anime_id
    WHERE x.artist_id = a.id AND n.aired_from IS NOT NULL) AS years
  FROM artist a`

/** Nothing known about them and at least one song. */
const UNKNOWN = `a.merged_into IS NULL AND a.mal_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM artist_external_ids e WHERE e.artist_id = a.id)
  AND NOT EXISTS (SELECT 1 FROM artist_fact f WHERE f.artist_id = a.id)
  AND EXISTS (SELECT 1 FROM music_artist x WHERE x.artist_id = a.id)`

const MOST_SONGS = `(SELECT count(*) FROM music_artist x
  WHERE x.artist_id = a.id) DESC, a.id`

export const openDatabase = async (url: string) => {
  assertLocalDatabase(url, false)
  const client = new pg.Client({
    connectionString: url,
    options: '-c default_transaction_read_only=on',
  })
  await client.connect()
  const rows = async (query: string, values: unknown[] = []) =>
    (await client.query(query, values)).rows as Artist[]
  return {
    byId: (ids: number[]) =>
      rows(`${SELECT} WHERE a.id = ANY($1) ORDER BY a.id`, [ids]),
    /** A repeatable random part of the population. */
    sample: (size: number, seed: string) =>
      rows(
        `${SELECT} WHERE ${UNKNOWN} ORDER BY md5(a.id::text || $2) LIMIT $1`,
        [size, seed]
      ),
    all: () => rows(`${SELECT} WHERE ${UNKNOWN} ORDER BY ${MOST_SONGS}`),
    close: () => client.end(),
  }
}
