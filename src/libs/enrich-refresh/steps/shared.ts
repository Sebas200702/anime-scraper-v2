import type { SQL } from 'drizzle-orm'
import type { db as Database } from '../../db.js'

export const idsOf = async (
  db: typeof Database,
  query: SQL
): Promise<number[]> => (await db.execute(query)).rows.map((r) => Number(r.id))

export const sumFilled = (
  fields: Record<string, { filled: number } | undefined>
): number => Object.values(fields).reduce((n, f) => n + (f?.filled ?? 0), 0)

/** Loads once, then hands out the rows of the ids asked for. */
export const memoRows = <T>(
  load: () => Promise<T[]>,
  idOf: (row: T) => number
) => {
  let rows: Promise<T[]> | undefined
  const all = () => (rows ??= load())
  return {
    all,
    async pick(ids: number[]) {
      const wanted = new Set(ids)
      return (await all()).filter((r) => wanted.has(idOf(r)))
    },
  }
}
