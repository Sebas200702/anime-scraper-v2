/**
 * A magazine shares its MAL number with a `producer` stub but owns its data in
 * `magazine*`. Everything here does nothing while the tables do not exist.
 */
import { type SQL, sql } from 'drizzle-orm'
import { chunk } from '../utils/chunk.js'

export interface Db {
  execute(query: SQL): PromiseLike<{ rows: unknown[] }>
}

export const hasMagazines = async (db: Db): Promise<boolean> => {
  const { rows } = await db.execute(
    sql`SELECT to_regclass('public.magazine') IS NOT NULL AS ok`
  )
  return (rows[0] as { ok: boolean }).ok
}

/** Writes the MAL name of each serialization; a rename on MAL replaces it. */
export const saveMagazines = async (
  db: Db,
  companies: { producerId: number; role: string; name: string | null }[]
): Promise<void> => {
  const names = new Map<number, string>()
  for (const { producerId, role, name } of companies)
    if (role === 'serialization' && name?.trim())
      names.set(producerId, name.trim())
  if (names.size === 0 || !(await hasMagazines(db))) return
  for (const batch of chunk([...names], 500)) {
    const values = sql.join(
      batch.map(([id, name]) => sql`(${id}::int, ${name}::text)`),
      sql`, `
    )
    await db.execute(sql`
      INSERT INTO magazine (mal_id, name) VALUES ${values}
      ON CONFLICT (mal_id) DO UPDATE SET name = EXCLUDED.name
      WHERE magazine.name IS DISTINCT FROM EXCLUDED.name`)
  }
}

/** Ids that are a magazine and no anime company: no company data for them. */
export const magazineOnlyIds = async (
  db: Db,
  ids: number[]
): Promise<Set<number>> => {
  const out = new Set<number>()
  if (ids.length === 0 || !(await hasMagazines(db))) return out
  for (const batch of chunk([...new Set(ids)], 1_000)) {
    const list = sql.join(
      batch.map((id) => sql`${id}::int`),
      sql`, `
    )
    const { rows } = await db.execute(sql`
      SELECT m.mal_id AS id FROM magazine m WHERE m.mal_id IN (${list})
        AND NOT EXISTS (SELECT 1 FROM anime_producer a
          WHERE a.producer_id = m.mal_id)`)
    for (const row of rows) out.add(Number((row as { id: number }).id))
  }
  return out
}
