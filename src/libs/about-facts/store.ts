import { type SQL, sql } from 'drizzle-orm'
import type { AboutColumn, AboutStore } from '../../types/aboutFacts.js'
import { type FillTarget, fillMissing } from '../wikidata-facts/fill.js'

interface Db {
  execute(query: SQL): PromiseLike<{ rows: unknown[] }>
}

const column = (name: AboutColumn, cast: FillTarget['cast']): FillTarget => ({
  table: 'character',
  column: name,
  cast,
})

const TARGETS: Record<AboutColumn, FillTarget> = {
  age: column('age', 'text'),
  height: column('height', 'int'),
  weight: column('weight', 'int'),
  blood_type: column('blood_type', 'text'),
  birthday: column('birthday', 'text'),
}

interface Row extends Record<string, unknown> {
  id: number
  name: string
  about: string
  age: string | null
  height: string | null
  weight: string | null
  blood_type: string | null
  birthday: string | null
  dateOfBirth: string | null
}

/**
 * `also`: ids to load even without a biography (saved birth years).
 * `only`: read these ids and no others.
 */
export const createAboutStore = (
  db: Db,
  also: number[] = [],
  only?: number[]
): AboutStore => ({
  async load(after, size) {
    const extra =
      also.length > 0
        ? sql` OR c.mal_id IN (${sql.join(
            also.map((id) => sql`${id}::int`),
            sql`, `
          )})`
        : sql``
    // Through `to_jsonb` so a dry run works before the column exists.
    const { rows } = await db.execute(sql`
      SELECT c.mal_id AS id, c.name, coalesce(c.about, '') AS about, c.age,
        c.height::text AS height, c.weight::text AS weight, c.blood_type,
        to_jsonb(c)->>'birthday' AS birthday,
        to_char(c.date_of_birth AT TIME ZONE 'UTC', 'YYYY-MM-DD')
          AS "dateOfBirth"
      FROM character c
      WHERE c.mal_id > ${after} AND (c.about <> ''${extra})
        ${
          only
            ? sql`AND c.mal_id IN (${sql.join(
                only.map((id) => sql`${id}::int`),
                sql`, `
              )})`
            : sql``
        }
      ORDER BY c.mal_id LIMIT ${size}`)
    return (rows as Row[]).map(
      ({ id, name, about, dateOfBirth, ...current }) => ({
        id: Number(id),
        name,
        about,
        current,
        dateOfBirth,
      })
    )
  },
  fill: (field, rows) => fillMissing(db, TARGETS[field], rows),
})
