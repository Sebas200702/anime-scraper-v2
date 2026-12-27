/**
 * Writing awards. Runs only with RUN_DB_TESTS=1 and a DATABASE_URL whose
 * database name starts with "scratch".
 */
import { beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { addAwards, addFacts } from '../src/libs/entity-facts/store.js'

const enabled =
  !!process.env.RUN_DB_TESTS &&
  new URL(process.env.DATABASE_URL ?? 'postgres://x/y').pathname.startsWith(
    '/scratch'
  )

const award = (value: string, year?: number) => ({
  id: 993000,
  kind: 'award',
  value,
  position: 0,
  source: 'wikidata',
  ...(year ? { details: [{ year }] } : {}),
})

describe.skipIf(!enabled)('award rows (Postgres)', () => {
  let db: typeof import('../src/libs/db.js').db

  const run = (query: string) => db.execute(sql.raw(query))
  const stored = async (columns: string) =>
    (
      await run(`SELECT ${columns} FROM staff_fact WHERE staff_id = 993000
        ORDER BY position`)
    ).rows

  beforeAll(async () => {
    ;({ db } = await import('../src/libs/db.js'))
    await run('ALTER TABLE staff_fact DROP COLUMN IF EXISTS details')
    await run('DELETE FROM staff WHERE mal_id = 993000')
    await run("INSERT INTO staff (mal_id, name) VALUES (993000, 'Winner')")
  })

  test('without the column the values are still written', async () => {
    expect(await addFacts(db, 'staff', [award('B prize', 2001)])).toBe(1)
    expect(
      await addAwards(db, 'staff', [award('B prize', 2001), award('C')])
    ).toEqual({ added: 1, detailed: 0 })
    expect(await stored('value, position')).toEqual([
      { value: 'B prize', position: 0 },
      { value: 'C', position: 1 },
    ])
  })

  test('with it, details fill once and new awards go last', async () => {
    await run('ALTER TABLE staff_fact ADD COLUMN IF NOT EXISTS details jsonb')
    const rows = [award('A', 1999), award('B prize', 2001), award('C')]
    expect(await addAwards(db, 'staff', rows)).toEqual({
      added: 1,
      detailed: 2,
    })
    expect(await addAwards(db, 'staff', rows)).toEqual({
      added: 0,
      detailed: 0,
    })
    expect(await stored('value, position, details')).toEqual([
      { value: 'B prize', position: 0, details: [{ year: 2001 }] },
      { value: 'C', position: 1, details: null },
      { value: 'A', position: 2, details: [{ year: 1999 }] },
    ])
  })
})
