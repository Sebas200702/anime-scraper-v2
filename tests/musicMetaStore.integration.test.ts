import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { db } from '../src/libs/db.js'
import {
  findAppleTargets,
  musicMetaRepository,
} from '../src/repositories/musicMeta.js'

/** S2/T9 against Postgres (RUN_DB_TESTS=1): ids 99060x. */
const RUN = Boolean(process.env.RUN_DB_TESTS)
const FOUND = 990601
const MISS = 990602
const SET = 990603

const cleanup = () =>
  db.execute(sql`DELETE FROM music WHERE id IN (${FOUND}, ${MISS}, ${SET})`)

const result = (musicId: number, album: string | null) => ({
  musicId,
  title: null,
  artist: null,
  album,
  durationSeconds: album ? 90 : null,
  releaseDate: album ? '2020-05-01' : null,
  covers: [],
})

describe.skipIf(!RUN)('music store metadata (Postgres)', () => {
  beforeAll(async () => {
    await cleanup()
    await db.execute(
      sql`INSERT INTO music (id, title, type, album) VALUES
          (${FOUND}, 'T', 'OP', NULL), (${MISS}, 'T', 'OP', NULL),
          (${SET}, 'T', 'ED', 'Kept')`
    )
    await db.execute(
      sql`INSERT INTO music_stream (music_id, provider, url, external_id) VALUES
          (${FOUND}, 'apple', 'https://music.apple.com/jp/a?i=1', '1'),
          (${MISS}, 'spotify', 'https://open.spotify.com/track/x', 'x'),
          (${SET}, 'apple', 'https://music.apple.com/us/a?i=3', '3')`
    )
  })
  afterAll(cleanup)

  test('targets songs with an apple id and an empty field', async () => {
    const ids = (await findAppleTargets()).map((t) => t.musicId)
    expect(ids.filter((id) => id >= FOUND && id <= SET)).toEqual([FOUND, SET])
  })

  test('fills empty columns and marks only answered songs', async () => {
    await musicMetaRepository.saveMusicMeta([
      result(FOUND, 'A'),
      result(MISS, null),
      result(SET, 'New'),
    ])
    const rows = (
      await db.execute(
        sql`SELECT id, album, duration, source FROM music
            WHERE id IN (${FOUND}, ${MISS}, ${SET}) ORDER BY id`
      )
    ).rows
    expect(rows).toEqual([
      { id: FOUND, album: 'A', duration: 90, source: 'store' },
      { id: MISS, album: null, duration: null, source: null },
      { id: SET, album: 'Kept', duration: 90, source: 'store' },
    ])
  })
})
