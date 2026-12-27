/** Writes planned corrections, each only over the value it was planned on. */
import { type SQL, sql } from 'drizzle-orm'
import type { Correction } from './correct-plan.js'
import type { Db } from './load.js'

interface CorrectDb extends Db {
  transaction<T>(run: (tx: Db) => Promise<T>): Promise<T>
}

const statement = (c: Correction): SQL => {
  const table = sql.raw(c.table === 'character' ? '"character"' : c.table)
  if (c.column) {
    const column = sql.raw(c.column)
    const key = sql.raw(c.table === 'artist' ? 'id' : 'mal_id')
    return sql`UPDATE ${table} SET ${column} = ${c.next}
      WHERE ${key} = ${c.id} AND ${column}::text = ${c.old} RETURNING 1`
  }
  const owner = sql.raw(`${c.table.replace('_fact', '')}_id`)
  const where = sql`${owner} = ${c.id} AND kind = ${c.label}
    AND value = ${c.old}`
  // A value the owner already has is removed rather than written twice.
  return c.next === null
    ? sql`DELETE FROM ${table} WHERE ${where} RETURNING 1`
    : sql`WITH gone AS (DELETE FROM ${table} WHERE ${where}
        RETURNING ${owner} AS owner, kind, position, source)
      INSERT INTO ${table} (${owner}, kind, value, position, source)
      SELECT owner, kind, ${c.next}, position, source FROM gone
      ON CONFLICT DO NOTHING RETURNING 1`
}

export const applyCorrections = (
  db: CorrectDb,
  plan: Correction[]
): Promise<number> =>
  db.transaction(async (tx) => {
    let done = 0
    for (const c of plan) {
      const { rows } = await tx.execute(statement(c))
      done += rows.length
    }
    return done
  })
