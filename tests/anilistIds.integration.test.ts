/**
 * One AniList id, one row. Runs only with RUN_DB_TESTS=1 and a DATABASE_URL
 * whose database name starts with "scratch".
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'

const enabled =
  !!process.env.RUN_DB_TESTS &&
  new URL(process.env.DATABASE_URL ?? 'postgres://x/y').pathname.startsWith(
    '/scratch'
  )

describe.skipIf(!enabled)('AniList ids held by a row (Postgres)', () => {
  let db: typeof import('../src/libs/db.js').db
  const A = 992000

  beforeAll(async () => {
    ;({ db } = await import('../src/libs/db.js'))
    await db.execute(
      sql.raw(`INSERT INTO staff (mal_id, name, anilist_id) VALUES
        (${A}, 'Holder', ${A}), (${A + 1}, 'Empty', NULL),
        (${A + 2}, 'Twin', NULL), (${A + 3}, 'Twin Two', NULL),
        (${A + 4}, 'Two Ids', ${A + 4})`)
    )
    await db.execute(
      sql.raw(`INSERT INTO staff_external_id (staff_id, source, value) VALUES
        (${A + 4}, 'anilist', '${A}')`)
    )
  })

  afterAll(async () => {
    await db.execute(sql.raw(`DELETE FROM staff WHERE mal_id >= ${A}`))
  })

  test('the matcher refuses an id another row holds or takes', async () => {
    const { setStaffAnilistIds } = await import(
      '../src/libs/images/anilist/staffTargets.js'
    )
    const changed = await setStaffAnilistIds([
      { staffId: A + 1, anilistStaffId: A },
      { staffId: A + 2, anilistStaffId: A + 9 },
      { staffId: A + 3, anilistStaffId: A + 9 },
    ])
    expect(changed).toBe(0)
  })

  test('the fill asks for no id a second row holds', async () => {
    const { loadPeople } = await import('../src/libs/anilist-fill/targets.js')
    const people = await loadPeople(db, 'staff', new Set())
    expect(people.filter((p) => p.id >= A)).toEqual([])
  })
})
