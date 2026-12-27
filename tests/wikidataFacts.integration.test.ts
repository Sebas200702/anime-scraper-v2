import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { db } from '../src/libs/db.js'
import { createFactsStore } from '../src/libs/wikidata-facts/store.js'

/** S2/S7 against Postgres (RUN_DB_TESTS=1): ids 99040x. */
const RUN = Boolean(process.env.RUN_DB_TESTS)
const STAFF = 990401
const CHARACTER = 990402
const COMPANY = 990403
const MAGAZINE = 990404
const ANIME = 990405
const SYNTHETIC = 1_000_000_000 + 990406

const cleanup = async () => {
  await db.execute(sql`DELETE FROM staff WHERE mal_id = ${STAFF}`)
  await db.execute(
    sql`DELETE FROM character WHERE mal_id IN (${CHARACTER}, ${SYNTHETIC})`
  )
  await db.execute(sql`DELETE FROM anime_producer WHERE anime_id = ${ANIME}`)
  await db.execute(
    sql`DELETE FROM producer WHERE mal_id IN (${COMPANY}, ${MAGAZINE})`
  )
  await db.execute(sql`DELETE FROM anime WHERE mal_id = ${ANIME}`)
}

describe.skipIf(!RUN)('wikidata facts store (Postgres)', () => {
  const store = createFactsStore(db)

  beforeAll(async () => {
    await cleanup()
    await db.execute(
      sql`INSERT INTO staff (mal_id, name, birthday) VALUES (${STAFF}, 'T', '')`
    )
    await db.execute(
      sql`INSERT INTO character (mal_id, name) VALUES
          (${CHARACTER}, 'T'), (${SYNTHETIC}, 'T')`
    )
    await db.execute(
      sql`INSERT INTO anime (mal_id, title) VALUES (${ANIME}, 'T')`
    )
    await db.execute(
      sql`INSERT INTO producer (mal_id) VALUES (${COMPANY}), (${MAGAZINE})`
    )
    await db.execute(
      sql`INSERT INTO anime_producer (anime_id, producer_id, role)
          VALUES (${ANIME}, ${COMPANY}, 'studio')`
    )
  })
  afterAll(cleanup)

  test('every column accepts its value once and only once', async () => {
    const writes = [
      ['staff', 'gender', STAFF, 'Female'],
      ['staff', 'birthday', STAFF, '1998-04'],
      ['staff', 'date_of_birth', STAFF, '1998-04-03T00:00:00Z'],
      ['character', 'gender', CHARACTER, 'Male'],
      ['character', 'date_of_birth', CHARACTER, '1998-04-03T00:00:00Z'],
      ['character', 'blood_type', CHARACTER, 'AB'],
      ['character', 'height', CHARACTER, 175],
      ['producer', 'established', COMPANY, 'Apr 3, 1998'],
    ] as const
    for (const [kind, field, id, value] of writes) {
      expect(await store.fill(kind, field, [{ id, value }])).toBe(1)
      expect(await store.fill(kind, field, [{ id, value }])).toBe(0)
    }
    const born = await db.execute(
      sql`SELECT to_char(date_of_birth AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') d
          FROM staff WHERE mal_id = ${STAFF}`
    )
    expect(born.rows).toEqual([{ d: '1998-04-03 00:00' }])
  })

  test('a producer without anime is never written or loaded', async () => {
    expect(
      await store.fill('producer', 'established', [
        { id: MAGAZINE, value: '1998' },
      ])
    ).toBe(0)
    const loaded = (await store.load('producer')).map((e) => e.id)
    expect(loaded).toContain(COMPANY)
    expect(loaded).not.toContain(MAGAZINE)
  })

  test('a synthetic character has only its AniList id', async () => {
    const synthetic = (await store.load('character')).find(
      (e) => e.id === SYNTHETIC
    )
    expect(synthetic).toMatchObject({ malId: null, anilistId: 990406 })
  })

  test('a character loads the birthday line of its `about`', async () => {
    await db.execute(
      sql`UPDATE character SET about = ${'Age: 17\n__Birthday__: May 3\nBirth year:\nHeight: 1'}
          WHERE mal_id = ${CHARACTER}`
    )
    const loaded = (await store.load('character')).find(
      (e) => e.id === CHARACTER
    )
    expect(loaded?.current.birthday).toBe('May 3\n?')
  })
})
