import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { db } from '../../src/libs/db.js'
import { entityStep } from '../../src/libs/enrich-refresh/steps/entity.js'
import { wikidataStep } from '../../src/libs/enrich-refresh/steps/wikidata.js'
import { DUE, OTHER, RUN, cleanup, column, sparql } from './catalogue.js'

/** Uniqueness is judged on the whole catalogue. */
describe.skipIf(!RUN)('enrich refresh evidence (Postgres)', () => {
  beforeAll(cleanup)
  afterAll(cleanup)

  test('a profile two people give in biographies is nobody own', async () => {
    await cleanup()
    const about = 'Twitter: @agencyacct'
    await db.execute(sql`INSERT INTO staff (mal_id, name, about)
      VALUES (${DUE}, 'D', ${about}), (${OTHER}, 'O', ${about})`)
    await entityStep(db, sparql([], []), 'staff', async () => []).run([DUE])
    expect(
      await column(sql`SELECT url FROM staff_external_link
        WHERE staff_id = ${DUE}`)
    ).toEqual([])
  })

  test.each(['staff', 'artist'] as const)(
    'a Wikidata profile shared with a row that is not due (%s)',
    async (kind) => {
      await cleanup()
      await db.execute(sql`INSERT INTO staff (mal_id, name)
        VALUES (${DUE}, 'D'), (${OTHER}, 'O')`)
      await db.execute(sql`INSERT INTO artist (id, name, mal_id)
        VALUES (${DUE}, 'D', ${DUE})`)
      const client = sparql([DUE, OTHER], [['x', 'agencyacct']])
      await wikidataStep(db, client, kind).run([DUE])
      expect(
        await column(
          sql.raw(`SELECT url FROM ${kind}_external_link
          WHERE ${kind}_id = ${DUE}`)
        )
      ).toEqual([])
    }
  )
})
