import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from 'bun:test'
import { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { sql } from 'drizzle-orm'
import type { ThemesPage } from '../src/libs/artist-merge/themes.js'
import { db } from '../src/libs/db.js'
import { runMergeArtists } from '../src/scripts/mergeArtists.js'
import { resolveArtistIds } from '../src/shared/artistResolver.js'
import { normalizeText } from '../src/utils/normalize.js'

/**
 * T14 through the script's entry point, on an empty scratch Postgres
 * (RUN_DB_TESTS=1): the run plans over every artist, so nothing else may be
 * in it.
 */
const RUN =
  Boolean(process.env.RUN_DB_TESTS) &&
  /\/scratch[^/]*$/.test(process.env.DATABASE_URL ?? '')

const mal = (externalId: number) => ({ node: { site: 'MAL', externalId } })
const page = (
  id: number,
  name: string,
  more: { mal?: number; members?: number[] } = {}
): ThemesPage => ({
  id,
  name: { main: name, native: null },
  synonyms: [],
  resources: { edges: more.mal ? [mal(more.mal)] : [] },
  members: { edges: (more.members ?? []).map((m) => ({ node: { id: m } })) },
  performances: [
    {
      song: {
        animethemes: [{ anime: { resources: { edges: [mal(990601)] } } }],
      },
    },
  ],
})
const PAGES = [
  page(1, 'Haru Kaze', { mal: 990601 }),
  page(2, 'Band Nine', { mal: 990608, members: [3] }),
  page(3, 'Solo Nine'),
  page(4, 'Ten Alias', { members: [5] }),
  page(5, 'Ten Person', { mal: 990610 }),
]

/** music id = artist id: every row has one song of the one anime. */
const ARTISTS: [number, string, number | null, number | null][] = [
  [990601, 'Haru Kaze', 990601, null],
  [990602, 'Kaze Haru', null, null],
  [990603, 'Yuki Mori', null, null],
  [990604, 'Mori Yuki', null, null],
  [990605, 'Aoi Sora', 990605, null],
  [990606, 'Mina Tsuki', 990606, null],
  [990607, 'Aoi Sora feat. Mina Tsuki', null, 990605],
  [990608, 'Band Nine', 990608, null],
  [990609, 'Solo Nine', null, 990608],
  [990610, 'Ten Person', 990610, null],
  [990611, 'Ten Alias', null, 990610],
]

const TABLES = [
  'artist',
  'music_artist',
  'artist_external_ids',
  'artist_media',
  'artist_fact',
  'artist_member',
]

const clean = async () => {
  await db.execute(sql`DELETE FROM artist WHERE id BETWEEN 990600 AND 990699`)
  await db.execute(sql`DELETE FROM music WHERE id BETWEEN 990600 AND 990699`)
  await db.execute(sql`DELETE FROM anime WHERE mal_id = 990601`)
}

const seed = async () => {
  await clean()
  await db.execute(
    sql`INSERT INTO anime (mal_id, title) VALUES (990601, 'T14')`
  )
  for (const [id, name, malId, person] of ARTISTS) {
    if (malId)
      await db.execute(sql`INSERT INTO staff (mal_id, name)
        VALUES (${malId}, ${name}) ON CONFLICT DO NOTHING`)
    await db.execute(sql`INSERT INTO artist (id, name, mal_id)
      VALUES (${id}, ${name}, ${malId})`)
    await db.execute(sql`INSERT INTO music (id, title, type)
      VALUES (${id}, ${name}, 'OP')`)
    await db.execute(sql`INSERT INTO anime_music (anime_id, music_id)
      VALUES (990601, ${id})`)
    await db.execute(sql`INSERT INTO music_artist (music_id, artist_id)
      VALUES (${id}, ${id})`)
    if (person)
      await db.execute(sql`INSERT INTO artist_external_ids
        (artist_id, mal_person_id) VALUES (${id}, ${person})`)
  }
  await db.execute(
    sql`UPDATE artist SET kind = 'person', country = 'JP' WHERE id = 990602`
  )
  await db.execute(sql`INSERT INTO artist_fact (artist_id, kind, value, source)
    VALUES (990610, 'alias', 'Ten Alias', 'wikidata')`)
  await db.execute(sql`INSERT INTO artist_member (group_id, member_id, source)
    VALUES (990611, 990610, 'animethemes')`)
}

const snapshot = async () => {
  const out: unknown[] = []
  for (const table of TABLES) {
    const { rows } = await db.execute(
      sql`SELECT to_jsonb(t)::text AS row FROM ${sql.identifier(table)} t
          ORDER BY 1`
    )
    out.push(rows)
  }
  return out
}

const column = async (query: ReturnType<typeof sql>) =>
  (await db.execute(query)).rows.map((r) => Object.values(r as object)[0])

const credits = (artist: number) =>
  column(sql`SELECT music_id FROM music_artist WHERE artist_id = ${artist}
    ORDER BY 1`)

let out = ''
const run = (argv: string[], more: object = {}) =>
  runMergeArtists(argv, {
    db,
    pages: PAGES,
    client: { query: async () => ({ results: { bindings: [] } }) },
    outDir: out,
    log: () => {},
    ...more,
  })

describe.skipIf(!RUN)('merge run (Postgres)', () => {
  beforeAll(async () => {
    out = await mkdtemp(`${tmpdir()}/artist-merge-`)
  })
  beforeEach(seed)
  afterAll(async () => {
    await clean()
    await rm(out, { recursive: true, force: true })
  })

  test('a dry run writes nothing', async () => {
    const before = await snapshot()
    const result = await run([])
    expect(result.plan?.merges.map((g) => g.source).sort()).toEqual([
      'evidence',
      'name_only',
    ])
    expect(result.undoFile).toBeUndefined()
    expect(await snapshot()).toEqual(before)
  })

  test('merges evidence only, links collaborations and members', async () => {
    const result = await run(['--apply'])
    expect(result.report).toMatchObject({
      merged: 1,
      collabs: 1,
      members: 1,
      unlinked: 1,
      skipped: [],
    })
    expect(
      await column(sql`SELECT id FROM artist
      WHERE merged_into IS NOT NULL`)
    ).toEqual([990602])
    expect(await credits(990601)).toEqual([990601, 990602])
    expect(await credits(990605)).toEqual([990605, 990607])
    expect(await credits(990606)).toEqual([990606, 990607])
    expect(
      await column(sql`SELECT member_id FROM artist_member
      WHERE group_id = 990608`)
    ).toEqual([990609])
    // A stage name is neither merged nor a group.
    expect(
      await column(sql`SELECT member_id FROM artist_member
        WHERE group_id = 990611`)
    ).toEqual([])
    const lines = (await readFile(result.undoFile!, 'utf8')).trim().split('\n')
    const types = lines.map((l) => JSON.parse(l).type)
    expect(types).toEqual([
      'intent',
      'done',
      'intent',
      'done',
      'intent',
      'done',
      'intent',
      'done',
    ])
  })

  test('a second run changes nothing', async () => {
    await run(['--apply'])
    const before = await snapshot()
    const again = await run(['--apply'])
    expect(again.report).toMatchObject({ merged: 0, collabs: 0, members: 0 })
    expect(await snapshot()).toEqual(before)
  })

  test('undo restores the run exactly, also after a cut write', async () => {
    const before = await snapshot()
    const { undoFile } = await run(['--apply'])
    await appendFile(undoFile!, '{"type":"inte')
    const result = await run(['--undo', undoFile!])
    expect(result.undo).toMatchObject({ undone: 4, skipped: [], left: [] })
    expect(await snapshot()).toEqual(before)
  })

  test('undo keeps what was written after the merge and says so', async () => {
    const { undoFile } = await run(['--apply'])
    await db.execute(sql`UPDATE artist SET kind = 'unit',
      birthday = '2000-01-02' WHERE id = 990601`)
    const result = await run(['--undo', undoFile!])
    expect(
      await column(sql`SELECT concat_ws(' ', kind, country, birthday)
      FROM artist WHERE id = 990601`)
    ).toEqual(['unit 2000-01-02'])
    expect(result.undo?.left).toEqual([
      expect.objectContaining({ table: 'artist', column: 'kind' }),
    ])
    expect(await credits(990602)).toEqual([990602])
  })

  test('undo ignores an entry whose transaction never committed', async () => {
    const before = await snapshot()
    const { undoFile } = await run(['--apply'])
    const merged = await snapshot()
    let aborted = ''
    await db
      .transaction(async (tx) => {
        const { rows } = await tx.execute(
          sql`SELECT pg_current_xact_id()::text AS id`
        )
        aborted = (rows[0] as { id: string }).id
        throw new Error('roll back')
      })
      .catch(() => {})
    const lines = (await readFile(undoFile!, 'utf8')).trim().split('\n')
    const intents = lines.map((l) => JSON.parse(l))
    await writeFile(
      undoFile!,
      intents
        .filter((l) => l.type === 'intent')
        .map((l) => `${JSON.stringify({ ...l, xid: aborted })}\n`)
        .join('')
    )
    const phantom = await run(['--undo', undoFile!])
    expect(phantom.undo).toMatchObject({ undone: 0 })
    expect(await snapshot()).toEqual(merged)
    // Killed between commit and completion: the transaction id proves it.
    await writeFile(
      undoFile!,
      intents
        .filter((l) => l.type === 'intent')
        .map((l) => `${JSON.stringify(l)}\n`)
        .join('')
    )
    expect((await run(['--undo', undoFile!])).undo).toMatchObject({ undone: 4 })
    expect(await snapshot()).toEqual(before)
  })

  test('rows whose evidence is gone by run time are skipped', async () => {
    const plan = `${out}/plan.json`
    await run(['--plan-out', plan])
    await db.execute(sql`DELETE FROM anime_music
      WHERE music_id IN (990602, 990606)`)
    const before = await snapshot()
    const result = await run(['--apply', '--plan', plan], {
      pages: PAGES.map((p) => ({ ...p, members: { edges: [] } })),
    })
    expect(result.report).toMatchObject({ merged: 0, collabs: 0, members: 0 })
    expect(result.report?.skipped.map((s) => s.keep).sort()).toEqual([
      990601, 990607, 990608, 990611,
    ])
    expect(await snapshot()).toEqual(before)
  })

  test('a credit inserted during the merge is swept to the winner', async () => {
    let insert: Promise<unknown> = Promise.resolve()
    let started = false
    const { undoFile } = await run(['--apply'], {
      onIntent: async () => {
        if (started) return
        started = true
        insert = db
          .execute(sql`INSERT INTO music_artist (music_id, artist_id)
            VALUES (990603, 990602)`)
          .then(() => {})
        await Bun.sleep(100)
      },
    })
    await insert
    const swept = await run(['--sweep', '--apply'])
    expect(await credits(990602)).toEqual([])
    expect(await credits(990601)).toEqual([990601, 990602, 990603])
    if (swept.undoFile) await run(['--undo', swept.undoFile])
    await run(['--undo', undoFile!])
    expect(await credits(990602)).toEqual([990602, 990603])
  })

  test('the sweep alone is dry until asked to write', async () => {
    await run(['--apply'])
    await db.execute(sql`INSERT INTO music_artist (music_id, artist_id)
      VALUES (990603, 990602)`)
    expect((await run(['--sweep'])).hidden).toBe(1)
    expect(await credits(990602)).toEqual([990603])
    const swept = await run(['--sweep', '--apply'])
    expect(await credits(990602)).toEqual([])
    await run(['--undo', swept.undoFile!])
    expect(await credits(990602)).toEqual([990603])
  })
})

describe.skipIf(!RUN)('name resolution (Postgres)', () => {
  const clean = () =>
    db.execute(sql`DELETE FROM artist WHERE id IN (990611, 990612)
      OR name = 'T14 Fresh'`)
  beforeAll(async () => {
    await clean()
    await db.execute(sql`INSERT INTO artist (id, name) VALUES
      (990611, 'T14 Winner'), (990612, 'T14 Hidden')`)
    await db.execute(
      sql`UPDATE artist SET merged_into = 990611 WHERE id = 990612`
    )
  })
  afterAll(clean)

  test('an ingest follows the merged row and creates no duplicate', async () => {
    const found = await resolveArtistIds(['t14 hidden', 'T14 Fresh'])
    expect(found.get(normalizeText('T14 Hidden'))).toBe(990611)
    expect(found.get(normalizeText('T14 Fresh'))).toBeNumber()
    const { rows } = await db.execute(sql`SELECT count(*)::int AS n
      FROM artist WHERE lower(name) = 't14 hidden'`)
    expect(rows[0]).toEqual({ n: 1 })
  })
})
