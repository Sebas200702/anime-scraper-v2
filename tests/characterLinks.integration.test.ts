/**
 * Dropping doubtful links. Runs only with RUN_DB_TESTS=1 and a DATABASE_URL
 * whose database name starts with "scratch".
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'

const enabled =
  !!process.env.RUN_DB_TESTS &&
  new URL(process.env.DATABASE_URL ?? 'postgres://x/y').pathname.startsWith(
    '/scratch'
  )

describe.skipIf(!enabled)('doubtful character links (Postgres)', () => {
  let db: typeof import('../src/libs/db.js').db
  let closeDb: () => Promise<void>
  const A = 991000

  beforeAll(async () => {
    ;({ db, closeDb } = await import('../src/libs/db.js'))
    const run = async (query: string) => void (await db.execute(sql.raw(query)))
    await run(`INSERT INTO character (mal_id, name, gender, about, anilist_id)
      VALUES
      (${A}, 'Rider', 'Male', 'She rides. Her spear is long.', ${A}),
      (${A + 1}, 'Two Words', 'Male', 'She rides. Her spear is long.', NULL),
      (${A + 2}, 'Archer', 'Male', 'He shoots his bow.', NULL),
      (${A + 3}, 'Differs', 'Female', NULL, NULL)`)
    await run(`INSERT INTO character_external
      (character_id, anilist_id, created_at, updated_at)
      SELECT mal_id, mal_id, now(), now() FROM character
      WHERE mal_id >= ${A}`)
    await run(`INSERT INTO character_external_id (character_id, source, value)
      VALUES (${A + 3}, 'anilist', '5')`)
  })

  afterAll(async () => {
    await closeDb?.()
  })

  test('a doubtful link no other row holds is kept', async () => {
    const { loadSuspects, loadOthers } = await import(
      '../src/libs/character-links/suspects.js'
    )
    expect(await loadSuspects(db)).toEqual([])
    expect((await loadOthers(db)).map((o) => o.id)).toEqual([A, A + 1, A + 3])
    await db.execute(
      sql.raw(`INSERT INTO character (mal_id, name, anilist_id) VALUES
        (${A + 4}, 'Holder', ${A}), (${A + 5}, 'Other', ${A + 3})`)
    )
  })

  test('drops only the doubtful links, once', async () => {
    const { dropLinks, loadSuspects, loadOthers } = await import(
      '../src/libs/character-links/suspects.js'
    )
    const found = await loadSuspects(db)
    expect(found.map((s) => [s.id, s.why, s.next])).toEqual([
      [A, 'contradiction', 'Female'],
      [A + 3, 'wikidata', null],
    ])
    expect((await loadOthers(db)).map((o) => o.id)).toEqual([A + 1])
    expect(await dropLinks(db, found)).toBe(2)
    expect(await dropLinks(db, found)).toBe(0)
    const { rows } = await db.execute(sql`SELECT c.gender,
        e.anilist_id AS link, c.anilist_id AS legacy FROM character c
      JOIN character_external e ON e.character_id = c.mal_id
      WHERE c.mal_id >= ${A} ORDER BY c.mal_id`)
    expect(rows).toEqual([
      { gender: 'Female', link: null, legacy: null },
      { gender: 'Male', link: A + 1, legacy: null },
      { gender: 'Male', link: A + 2, legacy: null },
      { gender: null, link: null, legacy: null },
    ] as never)
  })
})
