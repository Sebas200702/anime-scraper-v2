import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { runAboutFacts } from '../src/libs/about-facts/run.js'
import { createAboutStore } from '../src/libs/about-facts/store.js'
import { db } from '../src/libs/db.js'

/** S2/S9 against Postgres (RUN_DB_TESTS=1): ids 99050x. */
const RUN = Boolean(process.env.RUN_DB_TESTS)
const EMPTY = 990501
const SET = 990502

const cleanup = () =>
  db.execute(sql`DELETE FROM character WHERE mal_id IN (${EMPTY}, ${SET})`)

const ABOUT =
  'Age: 17\nHeight: 165 cm\nWeight: 49 kg\nBlood type: A\nBirthday: May 3, 1990'

describe.skipIf(!RUN)('about facts store (Postgres)', () => {
  const store = createAboutStore(db)
  const read = async (id: number) =>
    (
      await db.execute(
        sql`SELECT age, height, weight, blood_type, date_of_birth
            FROM character WHERE mal_id = ${id}`
      )
    ).rows[0]

  beforeAll(async () => {
    await cleanup()
    await db.execute(
      sql`INSERT INTO character (mal_id, name, about, age, height, weight, blood_type)
          VALUES (${EMPTY}, 'T', ${ABOUT}, '', NULL, NULL, NULL),
                 (${SET}, 'T', ${ABOUT}, '30', 180, 70, 'O')`
    )
  })
  afterAll(cleanup)

  test('fills empty columns once, never overwrites, never writes dates', async () => {
    const only = {
      ...store,
      load: async (after: number, size: number) =>
        (await store.load(Math.max(after, EMPTY - 1), size)).filter(
          (r) => r.id <= SET
        ),
    }
    const first = await runAboutFacts({ store: only, dry: false })
    expect(first.fields.age?.filled).toBe(1)
    expect(await read(EMPTY)).toEqual({
      age: '17',
      height: 165,
      weight: 49,
      blood_type: 'A',
      date_of_birth: null,
    })
    expect(await read(SET)).toEqual({
      age: '30',
      height: 180,
      weight: 70,
      blood_type: 'O',
      date_of_birth: null,
    })
    const again = await runAboutFacts({ store: only, dry: false })
    expect(again.fields.age?.filled).toBe(0)
  })
})
