import { sql } from 'drizzle-orm'
import { db } from '../libs/db.js'
import type { ReferenceRow } from '../libs/mappingReference/types.js'

/** DDL exacto de la tabla de referencia (S2). Idempotente. */
export const REFERENCE_TABLE_DDL = `CREATE TABLE IF NOT EXISTS ingest.anime_mapping_reference (
  mal_id integer PRIMARY KEY,
  kitsu_id integer,
  anilist_id integer,
  tvdb_id integer,
  source text NOT NULL,
  loaded_at timestamptz NOT NULL DEFAULT now()
)`

export const mappingReferenceRepository = {
  async ensureTable(): Promise<void> {
    await db.execute('CREATE SCHEMA IF NOT EXISTS ingest')
    await db.execute(REFERENCE_TABLE_DDL)
  },

  async upsert(rows: ReferenceRow[]): Promise<number> {
    if (rows.length === 0) return 0
    await db.execute(sql`
      INSERT INTO ingest.anime_mapping_reference
        (mal_id, kitsu_id, anilist_id, tvdb_id, source, loaded_at)
      SELECT v.mal_id, v.kitsu_id, v.anilist_id, v.tvdb_id, v.source, now()
      FROM (VALUES ${sql.join(
        rows.map(
          (r) =>
            sql`(${r.malId}::int, ${r.kitsuId}::int, ${r.anilistId}::int, ${r.tvdbId}::int, ${r.source}::text)`
        ),
        sql`, `
      )}) AS v(mal_id, kitsu_id, anilist_id, tvdb_id, source)
      ON CONFLICT (mal_id) DO UPDATE
      SET kitsu_id = excluded.kitsu_id,
          anilist_id = excluded.anilist_id,
          tvdb_id = excluded.tvdb_id,
          source = excluded.source,
          loaded_at = now()
    `)
    return rows.length
  },

  /** Fila de referencia del anime, o `undefined` (también si la tabla no existe). */
  async findByMalId(
    malId: number
  ): Promise<{ kitsuId: number | null; tvdbId: number | null } | undefined> {
    const result = await db.execute(sql`
      SELECT kitsu_id, tvdb_id FROM ingest.anime_mapping_reference
      WHERE mal_id = ${malId}
    `)
    const row = result.rows[0] as
      | { kitsu_id: number | null; tvdb_id: number | null }
      | undefined
    return row ? { kitsuId: row.kitsu_id, tvdbId: row.tvdb_id } : undefined
  },

  async listAnimeMalIds(): Promise<number[]> {
    const result = await db.execute('SELECT mal_id FROM anime ORDER BY mal_id')
    return (result.rows as { mal_id: number }[]).map((r) => r.mal_id)
  },
}
