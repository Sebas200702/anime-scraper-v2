/** Read-only look at the local database: the artists to identify. */
import pg from 'pg'
import type { Subject } from '../../libs/musicbrainz/match.js'
import { assertLocalDatabase } from '../../libs/wikidata-facts/args.js'

export interface Held extends Subject {
  current: Record<string, unknown>
}

const SELECT = `SELECT a.id, a.name, to_jsonb(a) AS current,
  array(SELECT m.title FROM music_artist x JOIN music m ON m.id = x.music_id
    WHERE x.artist_id = a.id AND m.title IS NOT NULL ORDER BY m.id) AS songs
  FROM artist a`

/** Nothing known about them and at least one song, in a repeatable order. */
const UNKNOWN = `a.merged_into IS NULL AND a.mal_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM artist_external_ids e WHERE e.artist_id = a.id)
  AND NOT EXISTS (SELECT 1 FROM artist_fact f WHERE f.artist_id = a.id)
  AND EXISTS (SELECT 1 FROM music_artist x WHERE x.artist_id = a.id)`

export const openDatabase = async (url: string) => {
  assertLocalDatabase(url, false)
  const client = new pg.Client({
    connectionString: url,
    options: '-c default_transaction_read_only=on',
  })
  await client.connect()
  const rows = async <T>(query: string, values: unknown[] = []) =>
    (await client.query(query, values)).rows as T[]
  return {
    byId: (ids: number[]) =>
      rows<Held>(`${SELECT} WHERE a.id = ANY($1) ORDER BY a.id`, [ids]),
    sample: (size: number, seed: string) =>
      rows<Held>(
        `${SELECT} WHERE ${UNKNOWN} ORDER BY md5(a.id::text || $2) LIMIT $1`,
        [size, seed]
      ),
    population: async () =>
      (
        await rows<{ n: number }>(
          `SELECT count(*)::int AS n FROM artist a WHERE ${UNKNOWN}`
        )
      )[0]?.n ?? 0,
    /** MusicBrainz ids already stored, to the artist holding each. */
    mbids: async () =>
      new Map(
        (
          await rows<{ id: number; mbid: string }>(
            `SELECT artist_id AS id, musicbrainz_id AS mbid
            FROM artist_external_ids WHERE musicbrainz_id IS NOT NULL`
          )
        ).map((r) => [r.mbid, r.id])
      ),
    close: () => client.end(),
  }
}
