import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { db, pool } from '../../src/libs/db.js'
import { withRefreshLock } from '../../src/libs/enrich-refresh/lock.js'
import { loadAnimeStaff } from '../../src/libs/images/anilist/staffTargets.js'
import { loadStaffRows } from '../../src/libs/images/artists/store.js'
import { staffTargets } from '../../src/libs/images/kitsu/targets.js'
import { loadTargets } from '../../src/libs/images/malGalleries/targets.js'
import { TARGET_SQL } from '../../src/scripts/images/wikidata.js'
import { initializeMalPeopleTasks } from '../../src/scripts/initializeMalPeopleTasks.js'

const RUN = Boolean(process.env.RUN_DB_TESTS)
/** REAL has another picture; X only the avatar of its profile. */
const [REAL, X] = [990901, 990902]
const WORK = 990900

const cleanup = async () => {
  await db.execute(sql`DELETE FROM ingest.task
    WHERE entity_id IN ('staff_image_990901', 'staff_image_990902')`)
  await db.execute(sql`DELETE FROM anime_external_ids WHERE anime_id = ${WORK}`)
  await db.execute(sql`DELETE FROM anime WHERE mal_id = ${WORK}`)
  await db.execute(sql`DELETE FROM staff WHERE mal_id IN (${REAL}, ${X})`)
}

describe.skipIf(!RUN)('an X avatar is not a picture to fillers', () => {
  beforeAll(async () => {
    await cleanup()
    await db.execute(
      sql`INSERT INTO anime (mal_id, title) VALUES (${WORK}, 'W')`
    )
    await db.execute(sql`INSERT INTO anime_external_ids
      (anime_id, anilist_id, created_at, updated_at)
      VALUES (${WORK}, 990900, now(), now())`)
    for (const [id, source] of [
      [REAL, 'mal'],
      [X, 'x'],
    ] as const) {
      await db.execute(
        sql`INSERT INTO staff (mal_id, name) VALUES (${id}, ${`R ${id}`})`
      )
      await db.execute(sql`INSERT INTO anime_staff (anime_id, staff_id, role)
        VALUES (${WORK}, ${id}, 'Art')`)
      await db.execute(sql`INSERT INTO staff_media
        (staff_id, media_type, src, source)
        VALUES (${id}, 'poster', ${`https://cdn.example/${id}.jpg`}, ${source})`)
    }
  })
  afterAll(cleanup)

  const mine = <T>(rows: T[], id: (row: T) => number) =>
    rows.filter((r) => id(r) === REAL || id(r) === X)

  test('Wikidata images target it', async () => {
    const { rows } = await db.execute(TARGET_SQL.staff(1_000_000))
    expect(mine(rows, (r) => Number(r.id)).map((r) => Number(r.id))).toEqual([
      X,
    ])
  })

  test('the MAL people tasks include it', async () => {
    await initializeMalPeopleTasks()
    const { rows } = await db.execute(sql`SELECT entity_id FROM ingest.task
      WHERE entity_id IN ('staff_image_990901', 'staff_image_990902')`)
    expect(rows.map((r) => r.entity_id)).toEqual([`staff_image_${X}`])
  })

  test('AniList and AnimeThemes see no image', async () => {
    const flags = (
      rows: { staffId?: number; malId?: number; hasImage: boolean }[]
    ) =>
      mine(rows, (r) => (r.staffId ?? r.malId)!)
        .sort((a, b) => (a.staffId ?? a.malId)! - (b.staffId ?? b.malId)!)
        .map((r) => r.hasImage)
    expect(flags(await loadAnimeStaff())).toEqual([true, false])
    expect(flags(await loadStaffRows())).toEqual([true, false])
  })

  test('Kitsu and the MAL galleries visit it first', async () => {
    const kitsu = mine(await staffTargets(), (r) => r.mal_id)
    expect(kitsu.map((r) => r.mal_id)).toEqual([X, REAL])
    const gallery = mine(await loadTargets('staff' as never, false), (r) => r)
    expect(gallery).toEqual([X, REAL])
  })

  const take = (steps: string[]) =>
    withRefreshLock(pool, async () => 'ran', steps)

  test('both author steps share one lock', async () => {
    await withRefreshLock(
      pool,
      async () => expect(await take(['images:authors:check'])).toBeNull(),
      ['images:authors']
    )
  })

  test('a run the lock skips says so and exits 3', async () => {
    await withRefreshLock(
      pool,
      async () => {
        const run = Bun.spawn(
          ['bun', 'src/scripts/enrichRefresh.ts', '--only', 'about'],
          { env: process.env, stdout: 'pipe', stderr: 'pipe' }
        )
        const text = await new Response(run.stderr).text()
        expect(await run.exited).toBe(3)
        expect(text).toContain('skipped')
      },
      ['about']
    )
  })
})
