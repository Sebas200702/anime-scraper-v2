import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import { db } from '../../src/libs/db.js'
import { createState } from '../../src/libs/enrich-refresh/state.js'
import { artistImagesStep } from '../../src/libs/enrich-refresh/steps/artists.js'
import { entityStep } from '../../src/libs/enrich-refresh/steps/entity.js'
import { studioLogosStep } from '../../src/libs/enrich-refresh/steps/logos.js'
import * as artistStore from '../../src/libs/images/artists/store.js'
import {
  ANIME,
  DUE,
  FRESH_G,
  FRESH_M,
  OTHER,
  RUN,
  cleanup,
  column,
  sparql,
} from './catalogue.js'

describe.skipIf(!RUN)('enrich refresh restraint (Postgres)', () => {
  beforeAll(cleanup)
  afterAll(cleanup)

  test('a start year our credits contradict is left empty', async () => {
    await cleanup()
    await db.execute(sql`INSERT INTO staff (mal_id, name)
      VALUES (${DUE}, 'D'), (${OTHER}, 'O')`)
    await db.execute(sql`INSERT INTO anime (mal_id, title, year)
      VALUES (${ANIME}, 'A', 2000)`)
    await db.execute(sql`INSERT INTO anime_staff (anime_id, staff_id, role)
      VALUES (${ANIME}, ${DUE}, 'Director')`)
    const client = sparql(
      [DUE, OTHER],
      [['start', '2020-01-01T00:00:00Z', '9']]
    )
    await entityStep(db, client, 'staff', async () => []).run([DUE, OTHER])
    expect(
      await column(sql`SELECT active_from FROM staff
        WHERE mal_id IN (${DUE}, ${OTHER}) ORDER BY mal_id`)
    ).toEqual([{ active_from: null }, { active_from: 2020 }])
  })

  test('members are added only between artists never tried', async () => {
    await cleanup()
    const ids = [DUE, OTHER, FRESH_G, FRESH_M]
    for (const id of ids) {
      await db.execute(sql`INSERT INTO artist (id, name)
        VALUES (${id}, ${`N${id}`})`)
      await db.execute(sql`INSERT INTO artist_external_ids
        (artist_id, animethemes_id) VALUES (${id}, ${id})`)
    }
    const themed = (id: number, member?: number) => ({
      id,
      name: { main: `N${id}`, native: null },
      synonyms: [],
      members: { edges: member ? [{ node: { id: member } }] : [] },
      groups: { edges: [] },
    })
    const step = entityStep(db, sparql([], []), 'artist', async () => [
      themed(DUE, OTHER),
      themed(OTHER),
      themed(FRESH_G, FRESH_M),
      themed(FRESH_M),
    ])
    // A person removed DUE's member; DUE was tried before.
    await createState(db).mark(step, [DUE])
    await step.run(ids)
    expect(
      await column(sql`SELECT group_id FROM artist_member
        WHERE group_id BETWEEN ${ANIME} AND ${ANIME + 99}`)
    ).toEqual([{ group_id: FRESH_G }])
  })

  test('the artist step does not decide who an artist is', async () => {
    await cleanup()
    const links = spyOn(artistStore, 'writeLinks')
    const pages = await mkdtemp(join(tmpdir(), 'pages-'))
    await writeFile(
      join(pages, 'artists-100-page-0001.json'),
      JSON.stringify({ data: { artistPagination: { data: [] } } })
    )
    await artistImagesStep(db, async () => pages).run([])
    expect(links).not.toHaveBeenCalled()
    links.mockRestore()
    await rm(pages, { recursive: true, force: true })
  })

  test('a studio that already has its logo still claims the company', async () => {
    await cleanup()
    for (const [producer, anime] of [
      [DUE, DUE],
      [OTHER, OTHER],
    ]) {
      await db.execute(sql`INSERT INTO producer (mal_id) VALUES (${producer})`)
      await db.execute(sql`INSERT INTO producer_title
        (producer_id, type, title) VALUES (${producer}, 'Default', 'Alpha')`)
      await db.execute(sql`INSERT INTO anime (mal_id, title)
        VALUES (${anime}, 'A')`)
      await db.execute(sql`INSERT INTO anime_producer
        (anime_id, producer_id, role) VALUES (${anime}, ${producer}, 'studio')`)
      await db.execute(sql`INSERT INTO anime_external_ids
        (anime_id, tmdb_id, created_at, updated_at)
        VALUES (${anime}, ${anime}, now(), now())`)
    }
    await db.execute(sql`INSERT INTO producer_media
      (producer_id, media_type, src, source)
      VALUES (${OTHER}, 'logo', 'https://x.test/a.png', 'tmdb')`)
    const key = process.env.TMDB_API_KEY
    process.env.TMDB_API_KEY = 'fake'
    const tmdb = spyOn(globalThis, 'fetch').mockImplementation((async (
      url: string
    ) =>
      Response.json(
        url.includes('/company/')
          ? { logos: [{ file_path: '/l.png', file_type: '.png' }] }
          : {
              genres: [{ id: 16 }],
              production_companies: [{ id: 5, name: 'Alpha' }],
            }
      )) as unknown as typeof fetch)
    await studioLogosStep().run([DUE])
    tmdb.mockRestore()
    process.env.TMDB_API_KEY = key ?? ''
    expect(
      await column(sql`SELECT src FROM producer_media
        WHERE producer_id = ${DUE}`)
    ).toEqual([])
  })
})
