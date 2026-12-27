/** Who is asked for: one AniList id per person and one person per id. */
import { sql } from 'drizzle-orm'
import type { Db } from '../entity-facts/load.js'

export interface Person {
  id: number
  anilistId: number
}

/** A row with one id, and an id no second row holds under any source. */
const UNIQUE = (ids: string) => `WITH i AS (${ids}), held AS (
    SELECT a FROM i GROUP BY a HAVING count(DISTINCT id) > 1
  )
  SELECT id, min(a) a FROM i GROUP BY id
  HAVING count(DISTINCT a) = 1 AND min(a) NOT IN (SELECT a FROM held)`

const STAFF = `WITH x AS (${UNIQUE(`SELECT mal_id id, anilist_id a FROM staff
    WHERE anilist_id IS NOT NULL
  UNION SELECT staff_id, value::int FROM staff_external_id
    WHERE source = 'anilist' AND value ~ '^[0-9]{1,9}$'`)})
  SELECT x.id, x.a AS "anilistId", 0 AS wave FROM x
  JOIN staff s ON s.mal_id = x.id
  ORDER BY s.favorites DESC NULLS LAST,
    (SELECT count(*) FROM character_voice_actor v WHERE v.staff_id = x.id)
    + (SELECT count(*) FROM anime_staff v WHERE v.staff_id = x.id) DESC, x.id`

const CHARACTERS = `WITH x AS (${UNIQUE(`SELECT character_id id, anilist_id a
    FROM character_external WHERE anilist_id IS NOT NULL
  UNION SELECT mal_id, anilist_id FROM "character" WHERE anilist_id IS NOT NULL
  UNION SELECT mal_id, mal_id - 1000000000 FROM "character"
    WHERE mal_id >= 1000000000`)})
  SELECT x.id, x.a AS "anilistId",
    CASE WHEN c.favorites IS NULL OR coalesce(c.gender, '') = ''
      OR coalesce(c.about, '') = '' THEN 1
    WHEN c.date_of_birth IS NULL OR coalesce(c.blood_type, '') = ''
      OR coalesce(c.age, '') = '' THEN 2 END AS wave
  FROM x JOIN "character" c ON c.mal_id = x.id
  ORDER BY wave, c.favorites DESC NULLS LAST, x.id`

export const loadPeople = async (
  db: Db,
  kind: 'staff' | 'characters',
  excluded: ReadonlySet<number>
) => {
  const query = kind === 'staff' ? STAFF : CHARACTERS
  const { rows } = await db.execute(sql.raw(query))
  return (rows as (Person & { wave: number | null })[]).filter(
    (r) => r.wave !== null && !(kind === 'characters' && excluded.has(r.id))
  )
}
