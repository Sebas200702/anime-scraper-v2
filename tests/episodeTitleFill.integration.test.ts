import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { db } from '../src/libs/db.js'
import { tmdbRepository } from '../src/repositories/tmdb.js'
import { tvdbEpisodesRepository } from '../src/repositories/tvdbEpisodes.js'

/** Date-only answers on "Episode NN" rows (RUN_DB_TESTS=1): anime 990400. */
const RUN = Boolean(process.env.RUN_DB_TESTS)
const ANIME = 990400
const AIRED = '2026-10-11'

const cleanup = async () => {
  await db.execute(sql`DELETE FROM anime WHERE mal_id = ${ANIME}`)
}

/** One fresh row per case: marker without date, real title, marker to name. */
const seed = async () => {
  await db.execute(sql`DELETE FROM episode WHERE anime_id = ${ANIME}`)
  await db.execute(sql`INSERT INTO episode (anime_id, number, title, aired)
    VALUES (${ANIME}, 1, 'Episode 01', ''), (${ANIME}, 2, 'Real title', ''),
      (${ANIME}, 3, 'Episode 03', '')`)
}

const rows = async () =>
  (
    await db.execute(sql`SELECT title, aired FROM episode
      WHERE anime_id = ${ANIME} ORDER BY number`)
  ).rows

const expected = [
  { title: 'Episode 01', aired: AIRED },
  { title: 'Real title', aired: AIRED },
  { title: 'New name', aired: AIRED },
]

/** Titles TVDB/TMDB send for episodes 1..3; the first has only a date. */
const sent = [null, 'Another name', 'New name']

describe.skipIf(!RUN)('episode title fill (Postgres)', () => {
  beforeAll(async () => {
    await cleanup()
    await db.execute(
      sql`INSERT INTO anime (mal_id, title) VALUES (${ANIME}, 'Fill')`
    )
  })
  afterAll(cleanup)

  test('TVDB: a date alone keeps the stored title', async () => {
    await seed()
    // With a stored date TVDB matches by day, then by number.
    await db.execute(sql`UPDATE episode SET aired = ${AIRED}
      WHERE anime_id = ${ANIME}`)
    await tvdbEpisodesRepository.saveTvdbEpisodes([
      {
        animeId: ANIME,
        episodes: sent.map((name, i) => ({
          number: i + 1,
          absoluteNumber: null,
          aired: AIRED,
          name,
          image: '',
        })),
      },
    ] as never)
    expect(await rows()).toEqual(expected)
  })

  test('TMDB: a date alone keeps the stored title and fills the date', async () => {
    await seed()
    await tmdbRepository.saveTmdbImages([
      {
        animeId: ANIME,
        backdrops: [],
        stills: [],
        episodes: sent.map((title, i) => ({
          number: i + 1,
          title,
          aired: AIRED,
        })),
      },
    ] as never)
    expect(await rows()).toEqual(expected)
  })
})
