import { sql } from 'drizzle-orm'
import { db } from '../../libs/db.js'
import { fillMissing } from '../../libs/wikidata-facts/fill.js'
import { mapAnilistGender } from '../../libs/wikidata-facts/values.js'
import { chunk } from '../../utils/chunk.js'

/**
 * AniList staff facts, fill-only, matched by `staff.anilist_id` (never by
 * name). The query only asks the birth **year**, so `date_of_birth` (day
 * precision) is never written from here.
 */

export interface StaffFactsInput {
  anilistId: number
  gender: string | null
  favourites: number | null
}

interface AnilistValue {
  anilistId: number
  value: string | number
}

export const collectStaffFacts = (staff: StaffFactsInput[]) => {
  const gender = new Map<number, string>()
  const favorites = new Map<number, number>()
  for (const s of staff) {
    const mapped = mapAnilistGender(s.gender)
    if (mapped) gender.set(s.anilistId, mapped)
    if (s.favourites !== null) favorites.set(s.anilistId, s.favourites)
  }
  const rows = (map: Map<number, string | number>): AnilistValue[] =>
    [...map].map(([anilistId, value]) => ({ anilistId, value }))
  return { gender: rows(gender), favorites: rows(favorites) }
}

/** AniList id -> `staff.mal_id`, only for ids held by exactly one row. */
const loadOwners = async (ids: number[]): Promise<Map<number, number>> => {
  const owners = new Map<number, number>()
  for (const batch of chunk([...new Set(ids)], 1_000)) {
    const { rows } = await db.execute(sql`
      SELECT anilist_id, min(mal_id) AS mal_id FROM staff
      WHERE anilist_id IN (${sql.join(
        batch.map((id) => sql`${id}::int`),
        sql`, `
      )})
      GROUP BY anilist_id HAVING count(*) = 1`)
    for (const row of rows as { anilist_id: number; mal_id: number }[])
      owners.set(Number(row.anilist_id), Number(row.mal_id))
  }
  return owners
}

export const saveStaffFacts = async (
  staff: StaffFactsInput[]
): Promise<void> => {
  const facts = collectStaffFacts(staff)
  const owners = await loadOwners(staff.map((s) => s.anilistId))
  for (const [column, cast] of [
    ['gender', 'text'],
    ['favorites', 'int'],
  ] as const) {
    const rows = facts[column].flatMap(({ anilistId, value }) => {
      const id = owners.get(anilistId)
      return id === undefined ? [] : [{ id, value }]
    })
    await fillMissing(db, { table: 'staff', column, cast }, rows)
  }
}
