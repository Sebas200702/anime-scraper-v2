import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { db } from '../src/libs/db.js'
import { MISSING_TARGETS } from '../src/libs/missingTasks/targets.js'
import { malCharacterPageRepository } from '../src/repositories/malCharacterPage.js'
import { malPeopleRepository } from '../src/repositories/malPeople.js'
import { enqueueMissing } from '../src/repositories/missingTasks.js'

/**
 * Integración del `about` de staff y personajes (T3/T4) contra Postgres local
 * (RUN_DB_TESTS=1). Ids en el rango 9909xx.
 */
const RUN = Boolean(process.env.RUN_DB_TESTS)
const [S_NULL, S_EMPTY, S_FULL, S_POPULAR, S_NICHE] = [
  990911, 990912, 990913, 990914, 990915,
]
const [C_NULL, C_FULL, C_ANILIST_ONLY] = [990921, 990922, 1_000_990_923]
const ANIME_BIG = 990931
const ANIME_SMALL = 990932

const cleanup = async () => {
  await db.execute(
    sql`DELETE FROM anime_staff WHERE anime_id IN (${ANIME_BIG}, ${ANIME_SMALL})`
  )
  await db.execute(
    sql`DELETE FROM anime_character WHERE anime_id IN (${ANIME_BIG}, ${ANIME_SMALL})`
  )
  await db.execute(
    sql`DELETE FROM anime WHERE mal_id IN (${ANIME_BIG}, ${ANIME_SMALL})`
  )
  await db.execute(
    sql`DELETE FROM staff WHERE mal_id BETWEEN 990911 AND 990919`
  )
  await db.execute(
    sql`DELETE FROM character WHERE mal_id BETWEEN 990921 AND 990929 OR mal_id = ${C_ANILIST_ONLY}`
  )
  await db.execute(
    sql`DELETE FROM ingest.task WHERE entity_id LIKE 'staff_image_99091%' OR entity_id LIKE 'character_about_99092%'`
  )
}

const aboutOf = async (table: 'staff' | 'character', id: number) =>
  (
    (
      await db.execute(
        sql`SELECT about FROM ${sql.raw(table)} WHERE mal_id = ${id}`
      )
    ).rows as unknown as { about: string | null }[]
  )[0]?.about

describe.skipIf(!RUN)('about de staff y personajes: fill-only', () => {
  beforeAll(async () => {
    await cleanup()
    await db.execute(
      sql`INSERT INTO anime (mal_id, title, members) VALUES (${ANIME_BIG}, 'big', 900000), (${ANIME_SMALL}, 'small', 10)`
    )
    await db.execute(sql`
      INSERT INTO staff (mal_id, name, about) VALUES
        (${S_NULL}, 'n', NULL), (${S_EMPTY}, 'e', ''), (${S_FULL}, 'f', 'kept'),
        (${S_POPULAR}, 'p', NULL), (${S_NICHE}, 'q', NULL)`)
    await db.execute(sql`
      INSERT INTO character (mal_id, name, about) VALUES
        (${C_NULL}, 'n', NULL), (${C_FULL}, 'f', 'kept'), (${C_ANILIST_ONLY}, 'a', NULL)`)
    await db.execute(
      sql`INSERT INTO anime_staff (anime_id, staff_id, role) VALUES (${ANIME_SMALL}, ${S_NICHE}, 'x'), (${ANIME_BIG}, ${S_POPULAR}, 'x')`
    )
  })
  afterAll(cleanup)

  test('staff: rellena null/vacío, nunca pisa un about existente', async () => {
    await malPeopleRepository.saveMalPeople([
      { staffMedia: [], staffAbout: [{ staffId: S_NULL, about: 'new' }] },
      { staffMedia: [], staffAbout: [{ staffId: S_EMPTY, about: 'new' }] },
      {
        staffMedia: [],
        staffAbout: [{ staffId: S_FULL, about: 'overwrite?' }],
      },
    ])
    expect(await aboutOf('staff', S_NULL)).toBe('new')
    expect(await aboutOf('staff', S_EMPTY)).toBe('new')
    expect(await aboutOf('staff', S_FULL)).toBe('kept')
  })

  test('staff sin biografía no escribe (null no pisa)', async () => {
    await malPeopleRepository.saveMalPeople([{ staffMedia: [] }])
    expect(await aboutOf('staff', S_FULL)).toBe('kept')
  })

  test('personajes: fill-only', async () => {
    await malCharacterPageRepository.saveMalCharacterPage([
      { characterId: C_NULL, about: 'bio' },
      { characterId: C_FULL, about: 'overwrite?' },
    ])
    expect(await aboutOf('character', C_NULL)).toBe('bio')
    expect(await aboutOf('character', C_FULL)).toBe('kept')
  })

  test('preset de personajes excluye ids solo-AniList y los que ya tienen about', async () => {
    await db.execute(
      sql`UPDATE character SET about = NULL WHERE mal_id = ${C_NULL}`
    )
    const base = MISSING_TARGETS['character-about-missing']
    if (!base) throw new Error('missing preset: character-about-missing')
    const target = {
      ...base,
      whereSql: `c.mal_id BETWEEN 990921 AND 1000990923 AND (${base.whereSql})`,
    }
    const result = await enqueueMissing(target, { dry: true })
    expect(result.matched).toBe(1)
  })

  test('preset de staff: más popular primero y encola con la identidad de malPeople', async () => {
    const base = MISSING_TARGETS['staff-about-missing']
    if (!base) throw new Error('missing preset: staff-about-missing')
    const target = {
      ...base,
      whereSql: `s.mal_id BETWEEN 990914 AND 990915 AND (${base.whereSql})`,
    }
    const result = await enqueueMissing(target, { dry: false })
    expect(result.matched).toBe(2)
    const rows = (
      await db.execute(sql`
        SELECT entity_id, source, task_type, status FROM ingest.task
        WHERE entity_id IN ('staff_image_990914', 'staff_image_990915') ORDER BY scheduled_at`)
    ).rows as unknown as {
      entity_id: string
      source: string
      task_type: string
      status: string
    }[]
    expect(rows.map((r) => r.entity_id)).toEqual([
      'staff_image_990914',
      'staff_image_990915',
    ])
    expect(
      rows.every(
        (r) =>
          r.source === 'malPeople' &&
          r.task_type === 'staff_image_hydration' &&
          r.status === 'pending'
      )
    ).toBe(true)
  })
})
