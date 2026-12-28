/**
 * The rows to enrich. A number that is studio and magazine is each on its own
 * side; while `magazine` does not exist it is neither.
 */
import { type SQL, sql } from 'drizzle-orm'
import type { EntityKind, Target } from '../../types/entityFacts.js'
import { type Db, hasMagazines } from '../magazines.js'

export type { Db }

const unique = (partition: string, value: string) =>
  `CASE WHEN count(*) OVER (PARTITION BY ${partition}) = 1 THEN ${value} END`

/** A shared stub holds both names: the company's is not the magazine's. */
const studio = (split: boolean) => `SELECT t.mal_id AS id, coalesce((
      SELECT n.title FROM producer_title n WHERE n.producer_id = t.mal_id
      ORDER BY ${split ? 'n.title IN (SELECT m.name FROM magazine m WHERE m.mal_id = t.mal_id),' : ''}
        n.title LIMIT 1), '') AS name,
    t.mal_id AS "malId", NULL AS "anilistId", t.about, to_jsonb(t) AS current
  FROM producer t
  WHERE EXISTS (SELECT 1 FROM anime_producer w WHERE w.producer_id = t.mal_id)
  ${
    split
      ? ''
      : `AND NOT EXISTS (SELECT 1 FROM manga_producer o
      WHERE o.producer_id = t.mal_id)`
  }
  ORDER BY t.mal_id`

const MAGAZINE = `SELECT t.mal_id AS id, t.name, t.mal_id AS "malId",
    NULL AS "anilistId", t.about, to_jsonb(t) AS current
  FROM magazine t ORDER BY t.mal_id`

const LOAD: Record<'staff' | 'artist' | 'character', string> = {
  staff: `SELECT t.mal_id AS id, t.name, t.mal_id AS "malId",
      ${unique('t.anilist_id', 't.anilist_id')} AS "anilistId",
      t.about, to_jsonb(t) - 'about' AS current
    FROM staff t ORDER BY t.mal_id`,
  artist: `SELECT t.id, t.name, ${unique('t.mal_id', 't.mal_id')} AS "malId",
      CASE WHEN count(*) OVER (PARTITION BY t.mal_id) = 1
        AND (SELECT count(*) FROM staff o WHERE o.anilist_id = s.anilist_id) = 1
        THEN s.anilist_id END AS "anilistId",
      s.about, to_jsonb(t) AS current
    FROM artist t LEFT JOIN staff s ON s.mal_id = t.mal_id ORDER BY t.id`,
  character: `SELECT t.mal_id AS id, t.name, t.mal_id AS "malId",
      x.anilist_id AS "anilistId", t.about, to_jsonb(t) - 'about' AS current
    FROM "character" t LEFT JOIN (
      SELECT character_id, min(anilist_id) AS anilist_id
      FROM character_external WHERE anilist_id IS NOT NULL
      GROUP BY character_id HAVING count(DISTINCT anilist_id) = 1
    ) x ON x.character_id = t.mal_id ORDER BY t.mal_id`,
}

export const loadTargets = async (
  db: Db,
  kind: EntityKind,
  limit?: number,
  only?: number[]
): Promise<Target[]> => {
  const window = limit ? sql` LIMIT ${limit}` : sql``
  let query: string
  if (kind === 'studio') query = studio(await hasMagazines(db))
  else if (kind === 'magazine') {
    if (!(await hasMagazines(db))) return []
    query = MAGAZINE
  } else query = LOAD[kind]
  // Around the query, so "shared by several rows" still sees every row.
  const picked = only
    ? sql`SELECT * FROM (${sql.raw(query)}) q WHERE q.id IN (${sql.join(
        only.map((id) => sql`${id}::int`),
        sql`, `
      )}) ORDER BY q.id`
    : sql.raw(query)
  const { rows } = await db.execute(sql`${picked}${window}`)
  return (rows as Target[]).map((row) => ({
    ...row,
    id: Number(row.id),
    malId: row.malId === null ? null : Number(row.malId),
    anilistId: row.anilistId === null ? null : Number(row.anilistId),
  }))
}
