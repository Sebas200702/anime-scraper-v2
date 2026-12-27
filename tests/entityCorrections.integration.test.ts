/**
 * The years-active rule against real tables. Runs only with RUN_DB_TESTS=1
 * and a DATABASE_URL whose database name starts with "scratch".
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'

const enabled =
  !!process.env.RUN_DB_TESTS &&
  new URL(process.env.DATABASE_URL ?? 'postgres://x/y').pathname.startsWith(
    '/scratch'
  )

describe.skipIf(!enabled)('years active (Postgres)', () => {
  let db: typeof import('../src/libs/db.js').db
  let closeDb: () => Promise<void>

  beforeAll(async () => {
    ;({ db, closeDb } = await import('../src/libs/db.js'))
    const run = async (query: string) => void (await db.execute(sql.raw(query)))
    await run(`INSERT INTO anime (mal_id, title, year)
      VALUES (880001, 'Old', 1990), (880002, 'New', 2012)`)
    await run(`INSERT INTO character (mal_id, name)
      VALUES (880001, 'Old Hero'), (880002, 'New Hero')`)
    await run(`INSERT INTO anime_character (anime_id, character_id, role)
      VALUES (880001, 880001, 'Main'), (880002, 880002, 'Main')`)
    await run(`INSERT INTO staff (mal_id, name, active_from) VALUES
      (880001, 'Dubbed Later', 2012), (880002, 'Voiced Then', 2012)`)
    await run(`INSERT INTO character_voice_actor
        (character_id, staff_id, language) VALUES
      (880001, 880001, 'English'), (880002, 880001, 'Japanese'),
      (880001, 880002, 'Japanese')`)
    await run(`INSERT INTO artist (id, name, mal_id, active_from) VALUES
      (880001, 'Dubbed Later', 880001, 2012),
      (880002, 'Voiced Then', 880002, 2012)`)
  })

  afterAll(async () => {
    await closeDb?.()
  })

  test('a dub role says nothing about when the actor started', async () => {
    const { planCorrections } = await import(
      '../src/libs/entity-facts/correct-plan.js'
    )
    const plan = await planCorrections(db)
    expect(
      plan.filter((c) => c.label === 'active_from').map((c) => [c.table, c.id])
    ).toEqual([
      ['staff', 880002],
      ['artist', 880002],
    ])
  })
})
