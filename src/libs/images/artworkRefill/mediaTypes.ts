/** Media types each anime already has a row of. */
import { sql } from 'drizzle-orm'

export type TypesOf = (animeIds: number[]) => Promise<Map<number, Set<string>>>

export const dbTypesOf: TypesOf = async (animeIds) => {
  const types = new Map<number, Set<string>>()
  if (animeIds.length === 0) return types
  const { db } = await import('../../db.js')
  const list = sql.raw(animeIds.map(Number).join(', '))
  const rows = await db.execute(sql`
    SELECT DISTINCT anime_id AS id, media_type AS type FROM anime_media
    WHERE anime_id IN (${list})`)
  for (const { id, type } of rows.rows as unknown as {
    id: number
    type: string
  }[])
    types.set(id, (types.get(id) ?? new Set<string>()).add(type))
  return types
}
