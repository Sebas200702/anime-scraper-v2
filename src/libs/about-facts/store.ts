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
}

interface Row extends Record<string, unknown> {
  id: number
  name: string
  about: string
  age: string | null
  height: string | null
  weight: string | null
  blood_type: string | null
}

export const createAboutStore = (db: Db): AboutStore => ({
  async load(after, size) {
    const { rows } = await db.execute(sql`
      SELECT mal_id AS id, name, about, age, height::text AS height,
        weight::text AS weight, blood_type
      FROM character
      WHERE mal_id > ${after} AND about IS NOT NULL AND about <> ''
      ORDER BY mal_id LIMIT ${size}`)
    return (rows as Row[]).map(({ id, name, about, ...current }) => ({
      id: Number(id),
      name,
      about,
      current,
    }))
  },
  fill: (field, rows) => fillMissing(db, TARGETS[field], rows),
})
