import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { db } from '../src/libs/db.js'
import type { AniListMediaProcessorResult } from '../src/processors/anilistMedia.js'
import { anilistMediaRepository } from '../src/repositories/anilistMedia.js'

/** S2/S5 against Postgres (RUN_DB_TESTS=1): staff 99030x, fill-only by id. */
const RUN = Boolean(process.env.RUN_DB_TESTS)
const [EMPTY, FILLED, TWIN_A, TWIN_B] = [990301, 990302, 990303, 990304]
const ANIME = 990300

const cleanup = async () => {
  await db.execute(
    sql`DELETE FROM staff WHERE mal_id BETWEEN ${EMPTY} AND ${TWIN_B}`
  )
}

const edge = (anilistId: number) => ({
  anilistId,
  name: `Nobody ${anilistId}`,
  nativeName: null,
  alternativeName: null,
  role: 'Director',
  gender: 'Female',
  birthYear: 1970,
  favourites: 7,
})

const rows = async () =>
  (
    await db.execute(
      sql`SELECT mal_id, gender, favorites, date_of_birth FROM staff
          WHERE mal_id BETWEEN ${EMPTY} AND ${TWIN_B} ORDER BY mal_id`
    )
  ).rows

describe.skipIf(!RUN)('anilistMedia · staff facts (Postgres)', () => {
  beforeAll(async () => {
    await cleanup()
    await db.execute(sql`
      INSERT INTO staff (mal_id, name, anilist_id, gender, favorites) VALUES
        (${EMPTY}, 'T990301', ${EMPTY}, NULL, NULL),
        (${FILLED}, 'T990302', ${FILLED}, 'Male', 1),
        (${TWIN_A}, 'T990303', ${TWIN_A}, NULL, NULL),
        (${TWIN_B}, 'T990304', ${TWIN_A}, NULL, NULL)`)
  })
  afterAll(cleanup)

  test('fills the empty ones, keeps values, skips shared ids; idempotent', async () => {
    const result = {
      mediaType: 'ANIME',
      mediaId: ANIME,
      anilistId: ANIME,
      characters: [],
      staff: [edge(EMPTY), edge(FILLED), edge(TWIN_A)],
      relations: [],
      externalLinks: [],
    } as unknown as AniListMediaProcessorResult
    const expected = [
      { mal_id: EMPTY, gender: 'Female', favorites: 7, date_of_birth: null },
      { mal_id: FILLED, gender: 'Male', favorites: 1, date_of_birth: null },
      { mal_id: TWIN_A, gender: null, favorites: null, date_of_birth: null },
      { mal_id: TWIN_B, gender: null, favorites: null, date_of_birth: null },
    ]
    await anilistMediaRepository.saveAnilistMedia([result])
    expect(await rows()).toEqual(expected as never)
    await anilistMediaRepository.saveAnilistMedia([result])
    expect(await rows()).toEqual(expected as never)
  })
})
