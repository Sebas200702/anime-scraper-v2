import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { db } from '../src/libs/db.js'
import { MISSING_TARGETS } from '../src/libs/missingTasks/targets.js'
import { enqueueMissing } from '../src/repositories/missingTasks.js'
import { initializeMalDetailsTasks } from '../src/scripts/initializeMalDetailsTasks.js'

/**
 * Integración del "missing-field" initializer (T2) contra Postgres local
 * (RUN_DB_TESTS=1). Anime en el rango 9909xx; el predicado real del preset se
 * acota a ese rango para no depender del resto del catálogo.
 */
const RUN = Boolean(process.env.RUN_DB_TESTS)
const TYPE = 'anime_mal_details_hydration'
const NO_STUDIO = 990901
const COMPLETE = 990902
const AIRING_NO_DAY = 990903
const NO_SCORE_DONE = 990904 // matchea, tarea completed
const NO_SCORE_LEASED = 990905 // matchea, tarea en vuelo
const NO_RATING_DEAD = 990906 // matchea, tarea dead_letter
const IDS = [
  NO_STUDIO,
  COMPLETE,
  AIRING_NO_DAY,
  NO_SCORE_DONE,
  NO_SCORE_LEASED,
  NO_RATING_DEAD,
]
const STUDIO_ID = 990990

const inList = (values: number[]) =>
  sql.join(
    values.map((v) => sql`${v}`),
    sql`, `
  )
const entity = (id: number) => `mal_details_${id}`

const target = (name: keyof typeof MISSING_TARGETS) => {
  const base = MISSING_TARGETS[name]
  if (!base) throw new Error(`unknown missing target: ${name}`)
  const scope = `a.mal_id BETWEEN 990901 AND 990989`
  return {
    ...base,
    whereSql: base.whereSql ? `${scope} AND (${base.whereSql})` : scope,
  }
}

const cleanup = async () => {
  await db.execute(sql`
    DELETE FROM ingest.task WHERE source = 'mal' AND task_type = ${TYPE}
      AND entity_id IN (${sql.join(
        IDS.map((id) => sql`${entity(id)}`),
        sql`, `
      )})
  `)
  await db.execute(sql`DELETE FROM anime WHERE mal_id IN (${inList(IDS)})`)
  await db.execute(sql`DELETE FROM producer WHERE mal_id = ${STUDIO_ID}`)
}

const insertAnime = (
  id: number,
  f: {
    score?: number
    rating?: string
    status?: string
    day?: string
    studio?: boolean
  }
) =>
  db.execute(sql`
    INSERT INTO anime (mal_id, title, score, rating, status, broadcast_day)
    VALUES (${id}, ${`t-${id}`}, ${f.score ?? null}, ${f.rating ?? null},
            ${f.status ?? 'Finished Airing'}, ${f.day ?? null})
  `)

const taskRow = async (id: number) =>
  (
    await db.execute(sql`
      SELECT status, attempts, priority, leased_until, payload
      FROM ingest.task WHERE source = 'mal' AND task_type = ${TYPE} AND entity_id = ${entity(id)}
    `)
  ).rows[0] as
    | {
        status: string
        attempts: number
        priority: number
        leased_until: Date | null
        payload: unknown
      }
    | undefined

const insertTask = (id: number, status: string, leased: boolean) =>
  db.execute(sql`
    INSERT INTO ingest.task (source, task_type, entity_id, payload, priority, status, attempts, leased_until)
    VALUES ('mal', ${TYPE}, ${entity(id)}, ${JSON.stringify({ animeId: id })}::jsonb, 5, ${status}, 2,
            ${leased ? sql`now() + interval '1 hour'` : sql`NULL`})
  `)

describe.skipIf(!RUN)('enqueueMissing (integration)', () => {
  beforeAll(async () => {
    await cleanup()
    await db.execute(sql`INSERT INTO producer (mal_id) VALUES (${STUDIO_ID})`)
    const full = { score: 8, rating: 'PG-13' }
    await insertAnime(NO_STUDIO, full)
    await insertAnime(COMPLETE, full)
    await insertAnime(AIRING_NO_DAY, { ...full, status: 'Currently Airing' })
    await insertAnime(NO_SCORE_DONE, { rating: 'PG-13' })
    await insertAnime(NO_SCORE_LEASED, { rating: 'PG-13' })
    await insertAnime(NO_RATING_DEAD, { score: 7 })
    for (const id of [
      COMPLETE,
      AIRING_NO_DAY,
      NO_SCORE_DONE,
      NO_SCORE_LEASED,
      NO_RATING_DEAD,
    ]) {
      await db.execute(sql`
        INSERT INTO anime_producer (anime_id, producer_id, role) VALUES (${id}, ${STUDIO_ID}, 'studio')
      `)
    }
    await insertTask(NO_SCORE_DONE, 'completed', false)
    await insertTask(NO_SCORE_LEASED, 'in_progress', true)
    await insertTask(NO_RATING_DEAD, 'dead_letter', false)
  })
  afterAll(cleanup)

  test('dry run counts matches and writes nothing', async () => {
    const result = await enqueueMissing(target('mal-details-missing'), {
      dry: true,
    })
    expect(result).toEqual({ matched: 5, created: 0, rearmed: 0 })
    expect(await taskRow(NO_STUDIO)).toBeUndefined()
    expect((await taskRow(NO_SCORE_DONE))?.status).toBe('completed')
  })

  test('enqueues only matching ids, re-arms finished ones, spares leased', async () => {
    const result = await enqueueMissing(target('mal-details-missing'), {
      dry: false,
    })
    expect(result.matched).toBe(5)
    expect(result.created).toBe(2) // NO_STUDIO, AIRING_NO_DAY
    expect(result.rearmed).toBe(2) // completed + dead_letter

    expect(await taskRow(COMPLETE)).toBeUndefined()
    for (const id of [
      NO_STUDIO,
      AIRING_NO_DAY,
      NO_SCORE_DONE,
      NO_RATING_DEAD,
    ]) {
      const row = await taskRow(id)
      expect(row?.status).toBe('pending')
      expect(row?.attempts).toBe(0)
      expect(row?.priority).toBe(15)
      expect(row?.payload).toEqual({ animeId: id })
    }
    const leased = await taskRow(NO_SCORE_LEASED)
    expect(leased?.status).toBe('in_progress')
    expect(leased?.attempts).toBe(2)
    expect(leased?.priority).toBe(5)
    expect(leased?.leased_until).not.toBeNull()
  })

  test('second run is idempotent (no new rows)', async () => {
    const before = await db.execute(
      sql`SELECT count(*)::int AS n FROM ingest.task WHERE task_type = ${TYPE}`
    )
    const result = await enqueueMissing(target('mal-details-missing'), {
      dry: false,
    })
    const after = await db.execute(
      sql`SELECT count(*)::int AS n FROM ingest.task WHERE task_type = ${TYPE}`
    )
    expect(result.created).toBe(0)
    expect(after.rows[0]).toEqual(before.rows[0])
    expect((await taskRow(NO_SCORE_LEASED))?.status).toBe('in_progress')
  })

  test('limit caps the matched set by relevance order', async () => {
    const result = await enqueueMissing(target('mal-details-missing'), {
      dry: true,
      limit: 2,
    })
    expect(result.matched).toBe(2)
  })

  test('refresh target re-arms completed score/rating tasks for every anime', async () => {
    await db.execute(sql`
      UPDATE ingest.task SET status = 'completed' WHERE entity_id = ${entity(NO_STUDIO)} AND task_type = ${TYPE}
    `)
    const result = await enqueueMissing(target('mal-details-refresh'), {
      dry: false,
    })
    expect(result.matched).toBe(6)
    expect((await taskRow(NO_STUDIO))?.status).toBe('pending')
    expect((await taskRow(COMPLETE))?.status).toBe('pending')
    expect((await taskRow(NO_SCORE_LEASED))?.status).toBe('in_progress')
  })
})

describe.skipIf(!RUN)('existing MAL details initializer (unchanged)', () => {
  test('still seeds one pending priority-15 task per anime, idempotently', async () => {
    const { rows } = await db.execute(sql`SELECT count(*)::int AS n FROM anime`)
    // Siembra TODO el catálogo: solo en una DB de pruebas pequeña.
    if ((rows[0] as { n: number }).n > 1000) return
    await cleanup()
    await insertAnime(NO_STUDIO, {})
    await initializeMalDetailsTasks()
    const first = await taskRow(NO_STUDIO)
    expect(first?.status).toBe('pending')
    expect(first?.priority).toBe(15)
    expect(first?.payload).toEqual({ animeId: NO_STUDIO })
    await db.execute(
      sql`UPDATE ingest.task SET status = 'completed' WHERE entity_id = ${entity(NO_STUDIO)}`
    )
    await initializeMalDetailsTasks()
    expect((await taskRow(NO_STUDIO))?.status).toBe('completed') // DO NOTHING: no re-arma
    await cleanup()
  })
})
