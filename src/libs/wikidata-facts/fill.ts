import { type SQL, sql } from 'drizzle-orm'
import type { FactField, FactKind, FillRow } from '../../types/wikidataFacts.js'
import { chunk } from '../../utils/chunk.js'

export interface FillTarget {
  table: 'staff' | 'character' | 'producer' | 'magazine' | 'artist'
  /** Primary key column; `mal_id` unless said. */
  key?: 'id'
  column: string
  cast: 'text' | 'int' | 'timestamptz' | 'date'
  /** Extra condition on the row (`t`). */
  guard?: string
}

/** A magazine shares `producer` ids: only ids of anime companies are written. */
const ANIME_COMPANY =
  'EXISTS (SELECT 1 FROM anime_producer ap WHERE ap.producer_id = t.mal_id)'

const staff = (column: string, cast: FillTarget['cast'] = 'text') =>
  ({ table: 'staff', column, cast }) satisfies FillTarget
const character = (column: string, cast: FillTarget['cast'] = 'text') =>
  ({ table: 'character', column, cast }) satisfies FillTarget

export const FILLS: Record<FactKind, Partial<Record<FactField, FillTarget>>> = {
  staff: {
    gender: staff('gender'),
    date_of_birth: staff('date_of_birth', 'timestamptz'),
    birthday: staff('birthday'),
  },
  character: {
    gender: character('gender'),
    date_of_birth: character('date_of_birth', 'timestamptz'),
    blood_type: character('blood_type'),
    height: character('height', 'int'),
  },
  producer: {
    established: {
      table: 'producer',
      column: 'established',
      cast: 'text',
      guard: ANIME_COMPANY,
    },
  },
}

/** Fill-only UPDATE: the empty check lives in the statement itself. */
export const buildFillQuery = (target: FillTarget, rows: FillRow[]): SQL => {
  const column = sql.raw(target.column)
  const cast = sql.raw(target.cast)
  const values = sql.join(
    rows.map((r) => sql`(${r.id}::int, ${r.value}::${cast})`),
    sql`, `
  )
  const guard = target.guard ? sql` AND ${sql.raw(target.guard)}` : sql``
  const key = sql.raw(target.key ?? 'mal_id')
  return sql`UPDATE ${sql.raw(target.table)} t SET ${column} = v.value
    FROM (VALUES ${values}) AS v(id, value)
    WHERE t.${key} = v.id
      AND (t.${column} IS NULL OR t.${column}::text = '')${guard}
    RETURNING t.${key}`
}

interface Executor {
  execute(query: SQL): PromiseLike<{ rows: unknown[] }>
}

/** Returns how many rows changed. */
export const fillMissing = async (
  db: Executor,
  target: FillTarget,
  rows: FillRow[]
): Promise<number> => {
  let changed = 0
  for (const batch of chunk(rows, 1_000)) {
    changed += (await db.execute(buildFillQuery(target, batch))).rows.length
  }
  return changed
}
