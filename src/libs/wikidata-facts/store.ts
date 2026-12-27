import { type SQL, sql } from 'drizzle-orm'
import type { Entity, FactKind, FactsStore } from '../../types/wikidataFacts.js'
import { ANILIST_ONLY_ID_BASE } from '../../utils/anilistCast.js'
import { ABOUT_BIRTHDAY_PATTERN } from './birthday.js'
import { FILLS, fillMissing } from './fill.js'

interface Db {
  execute(query: SQL): PromiseLike<{ rows: unknown[] }>
}

const BASE = sql.raw(`${ANILIST_ONLY_ID_BASE}`)

/**
 * Stable order over every row with an id (filled or not), so a `--limit`
 * window is the same on every run. An AniList id shared by several rows is
 * dropped.
 */
const LOAD: Record<FactKind, SQL> = {
  staff: sql`
    SELECT mal_id AS id, mal_id AS "malId",
      CASE WHEN count(*) OVER (PARTITION BY anilist_id) = 1
        THEN anilist_id END AS "anilistId",
      gender, date_of_birth::text AS date_of_birth, birthday
    FROM staff ORDER BY mal_id`,
  character: sql`
    WITH ids AS (
      SELECT c.mal_id AS id,
        CASE WHEN c.mal_id < ${BASE} THEN c.mal_id END AS "malId",
        CASE WHEN c.anilist_id <> ce.anilist_id THEN NULL
          ELSE COALESCE(ce.anilist_id, c.anilist_id,
            CASE WHEN c.mal_id >= ${BASE} THEN c.mal_id - ${BASE} END)
        END AS anilist,
        c.gender, c.date_of_birth::text AS date_of_birth, c.blood_type,
        c.height::text AS height,
        (SELECT string_agg(COALESCE(NULLIF(m[1], ''), '?'), E'\\n')
          FROM regexp_matches(c.about, ${ABOUT_BIRTHDAY_PATTERN}::text, 'gi') AS m)
          AS birthday
      FROM character c
      LEFT JOIN character_external ce ON ce.character_id = c.mal_id
    )
    SELECT ids.*,
      CASE WHEN count(*) OVER (PARTITION BY anilist) = 1
        THEN anilist END AS "anilistId"
    FROM ids ORDER BY id`,
  producer: sql`
    SELECT p.mal_id AS id, p.mal_id AS "malId", NULL AS "anilistId",
      p.established
    FROM producer p
    WHERE EXISTS (SELECT 1 FROM anime_producer ap WHERE ap.producer_id = p.mal_id)
    ORDER BY p.mal_id`,
}

interface Row extends Record<string, unknown> {
  id: number
  malId: number | null
  anilistId: number | null
}

export const createFactsStore = (db: Db): FactsStore => ({
  async load(kind, limit) {
    const window = limit ? sql` LIMIT ${limit}` : sql``
    const { rows } = await db.execute(sql`${LOAD[kind]}${window}`)
    return (rows as Row[]).map(
      ({ id, malId, anilistId, anilist: _, ...current }) => ({
        id: Number(id),
        malId: malId === null ? null : Number(malId),
        anilistId: anilistId === null ? null : Number(anilistId),
        current: current as Entity['current'],
      })
    )
  },
  async fill(kind, field, rows) {
    const target = FILLS[kind][field]
    if (!target) throw new Error(`${kind} has no column for ${field}`)
    return fillMissing(db, target, rows)
  },
})
