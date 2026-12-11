import type { sql } from 'drizzle-orm'
import { db } from '../../db.js'

export const rowsOf = async <T>(query: ReturnType<typeof sql>): Promise<T[]> =>
  (await db.execute(query)).rows as T[]
