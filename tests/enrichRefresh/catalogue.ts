/** Rows 9907xx and a fake Wikidata for the whole-catalogue specs. */
import { sql } from 'drizzle-orm'
import { db } from '../../src/libs/db.js'

export const RUN = Boolean(process.env.RUN_DB_TESTS)
export const [DUE, OTHER, FRESH_G, FRESH_M] = [990701, 990702, 990703, 990704]
export const ANIME = 990700

export const cleanup = async () => {
  await db.execute(sql`DELETE FROM ingest.task WHERE source = 'enrichRefresh'`)
  await db.execute(
    sql`DELETE FROM artist WHERE id BETWEEN ${ANIME} AND ${ANIME + 99}`
  )
  await db.execute(sql`DELETE FROM anime_external_ids
    WHERE anime_id BETWEEN ${ANIME} AND ${ANIME + 99}`)
  for (const table of ['anime', 'staff', 'producer'])
    await db.execute(
      sql.raw(
        `DELETE FROM ${table} WHERE mal_id BETWEEN ${ANIME} AND ${ANIME + 99}`
      )
    )
}

export const column = async (query: ReturnType<typeof sql>) =>
  (await db.execute(query)).rows

/** Answers `VALUES` queries for the ids in them, others for every id given. */
export const sparql = (ids: number[], claims: [string, string, string?][]) => ({
  query: async (query: string) => {
    const asked = /VALUES \?id \{([^}]*)\}/.exec(query)?.[1]
    const wanted = asked ? ids.filter((id) => asked.includes(`"${id}"`)) : ids
    return {
      results: {
        bindings: wanted.flatMap((id) =>
          claims.map(([prop, value, precision]) => ({
            id: { value: String(id) },
            item: { value: `http://www.wikidata.org/entity/Q${id}` },
            prop: { value: prop },
            value: { value },
            ...(precision ? { precision: { value: precision } } : {}),
          }))
        ),
      },
    }
  },
})
