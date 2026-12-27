/** Row changes that keep what they need to be reverted exactly. */
import { type SQL, sql } from 'drizzle-orm'
import type { Op } from '../../types/artistMerge.js'

export interface Tx {
  execute(query: SQL): PromiseLike<{ rows: unknown[] }>
}
export interface MergeDb extends Tx {
  transaction<T>(run: (tx: Tx) => Promise<T>): Promise<T>
}

export type Row = Record<string, unknown>

/** The columns that name one row; also the only tables a merge may touch. */
export const KEYS: Record<string, string[]> = {
  artist: ['id'],
  music_artist: ['music_id', 'artist_id'],
  artist_external_link: ['id'],
  artist_external_ids: ['artist_id'],
  artist_media: ['id'],
  artist_fact: ['artist_id', 'kind', 'value'],
  artist_member: ['group_id', 'member_id'],
}

const names = (columns: string[]) =>
  sql.join(
    columns.map((c) => sql.identifier(c)),
    sql`, `
  )

const record = (table: string, value: Row) =>
  sql`jsonb_populate_record(NULL::${sql.identifier(table)},
    ${JSON.stringify(value)}::jsonb)`

const at = (table: string, key: Row) => {
  const columns = KEYS[table]!
  return sql`(${names(columns)}) =
    (SELECT ${names(columns)} FROM ${record(table, key)})`
}

const keyOf = (table: string, row: Row): Row =>
  Object.fromEntries(KEYS[table]!.map((c) => [c, row[c]]))

export const rowsOf = async (
  tx: Tx,
  table: string,
  column: string,
  id: number
): Promise<Row[]> => {
  const { rows } = await tx.execute(
    sql`SELECT to_jsonb(t) AS row FROM ${sql.identifier(table)} t
        WHERE t.${sql.identifier(column)} = ${id} FOR UPDATE`
  )
  return rows.map((r) => (r as { row: Row }).row)
}

const changed = (result: { rows: unknown[] }, table: string) => {
  if (result.rows.length !== 1)
    throw new Error(`${table}: expected one row, got ${result.rows.length}`)
}

/** Writes the columns of `values` and answers the row as it was left. */
const set = async (
  tx: Tx,
  table: string,
  key: Row,
  values: Row
): Promise<Row> => {
  const columns = Object.keys(values)
  const result = await tx.execute(
    sql`UPDATE ${sql.identifier(table)} t SET (${names(columns)}) =
      (SELECT ${names(columns)} FROM ${record(table, values)})
      WHERE ${at(table, key)} RETURNING to_jsonb(t) AS row`
  )
  changed(result, table)
  return (result.rows[0] as { row: Row }).row
}

const remove = async (tx: Tx, table: string, key: Row) =>
  changed(
    await tx.execute(
      sql`DELETE FROM ${sql.identifier(table)} WHERE ${at(table, key)}
          RETURNING 1`
    ),
    table
  )

const insert = async (tx: Tx, table: string, row: Row): Promise<Row> => {
  const columns = Object.keys(row)
  const result = await tx.execute(
    sql`INSERT INTO ${sql.identifier(table)} AS t (${names(columns)})
        OVERRIDING SYSTEM VALUE
        SELECT ${names(columns)} FROM ${record(table, row)}
        RETURNING to_jsonb(t) AS row`
  )
  return (result.rows[0] as { row: Row }).row
}

const find = async (
  tx: Tx,
  table: string,
  key: Row
): Promise<Row | undefined> => {
  const { rows } = await tx.execute(
    sql`SELECT to_jsonb(t) AS row FROM ${sql.identifier(table)} t
        WHERE ${at(table, key)} FOR UPDATE`
  )
  return (rows[0] as { row: Row } | undefined)?.row
}

const pick = (row: Row, columns: string[]): Row =>
  Object.fromEntries(columns.map((c) => [c, row[c]]))

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export const createRecorder = (tx: Tx, ops: Op[]) => ({
  async update(table: string, row: Row, values: Row) {
    const columns = Object.keys(values)
    const left = await set(tx, table, keyOf(table, row), values)
    ops.push({
      table,
      kind: 'update',
      key: keyOf(table, left),
      before: pick(row, columns),
      after: pick(left, columns),
    })
  },
  async delete(table: string, row: Row) {
    await remove(tx, table, keyOf(table, row))
    ops.push({ table, kind: 'delete', key: keyOf(table, row), before: row })
  },
  async insert(table: string, row: Row) {
    const left = await insert(tx, table, row)
    ops.push({ table, kind: 'insert', key: keyOf(table, left), after: left })
  },
})

export type Recorder = ReturnType<typeof createRecorder>

/** What undo leaves alone because someone wrote there after the merge. */
export interface Left {
  table: string
  key: Row
  column?: string
  reason: string
}

/** Reverts one change, only where the database still holds what it wrote. */
export const revert = async (tx: Tx, op: Op): Promise<Left[]> => {
  if (!KEYS[op.table]) throw new Error(`Unknown table ${op.table}`)
  const left = (reason: string, column?: string): Left => ({
    table: op.table,
    key: op.key,
    ...(column ? { column } : {}),
    reason,
  })
  const current = await find(tx, op.table, op.key)
  if (op.kind === 'delete') {
    if (current) return [left('a row with this key exists again')]
    await insert(tx, op.table, op.before!)
    return []
  }
  if (!current) return [left('the row is gone')]
  if (op.kind === 'insert') {
    const edited = Object.keys(op.after!).some(
      (c) => !same(current[c], op.after![c])
    )
    if (edited) return [left('the inserted row was edited')]
    await remove(tx, op.table, op.key)
    return []
  }
  const skipped: Left[] = []
  const back: Row = {}
  for (const [column, written] of Object.entries(op.after!))
    if (same(current[column], written)) back[column] = op.before![column]
    else skipped.push(left('written after the merge', column))
  if (Object.keys(back).length === 0) return skipped
  const restored = {
    ...op.key,
    ...pick(
      back,
      KEYS[op.table]!.filter((c) => c in back)
    ),
  }
  if (!same(restored, op.key) && (await find(tx, op.table, restored)))
    return [...skipped, left('the old key is taken')]
  await set(tx, op.table, op.key, back)
  return skipped
}
