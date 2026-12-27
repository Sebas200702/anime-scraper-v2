/** The rows to enrich. A producer id that is studio and magazine is neither. */
import { type SQL, sql } from 'drizzle-orm'
import type { EntityKind, Target } from '../../types/entityFacts.js'

export interface Db {
  execute(query: SQL): PromiseLike<{ rows: unknown[] }>
}

const unique = (partition: string, value: string) =>
  `CASE WHEN count(*) OVER (PARTITION BY ${partition}) = 1 THEN ${value} END`

const producer = (works: 'anime' | 'manga') => {
  const other = works === 'anime' ? 'manga' : 'anime'
  return `SELECT t.mal_id AS id, coalesce((SELECT min(n.title)
      FROM producer_title n WHERE n.producer_id = t.mal_id), '') AS name,
      t.mal_id AS "malId", NULL AS "anilistId", t.about, to_jsonb(t) AS current
    FROM producer t
    WHERE EXISTS (SELECT 1 FROM ${works}_producer w WHERE w.producer_id = t.mal_id)
      AND NOT EXISTS (SELECT 1 FROM ${other}_producer o
        WHERE o.producer_id = t.mal_id)
    ORDER BY t.mal_id`
}

const LOAD: Record<EntityKind, string> = {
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
  studio: producer('anime'),
  magazine: producer('manga'),
}

export const loadTargets = async (
  db: Db,
  kind: EntityKind,
  limit?: number
): Promise<Target[]> => {
  const window = limit ? sql` LIMIT ${limit}` : sql``
  const { rows } = await db.execute(sql`${sql.raw(LOAD[kind])}${window}`)
  return (rows as Target[]).map((row) => ({
    ...row,
    id: Number(row.id),
    malId: row.malId === null ? null : Number(row.malId),
    anilistId: row.anilistId === null ? null : Number(row.anilistId),
  }))
}
