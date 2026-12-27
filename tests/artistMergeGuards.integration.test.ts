/**
 * Each guard of the merge and its undo. Runs only with RUN_DB_TESTS=1 on an
 * empty scratch database.
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from 'bun:test'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { sql } from 'drizzle-orm'
import type { ThemesPage } from '../src/libs/artist-merge/themes.js'
import { db } from '../src/libs/db.js'
import { runMergeArtists } from '../src/scripts/mergeArtists.js'

const RUN =
  Boolean(process.env.RUN_DB_TESTS) &&
  /\/scratch[^/]*$/.test(process.env.DATABASE_URL ?? '')

const [WIN, LOSE, OTHER] = [990701, 990702, 990703]
const PAGES: ThemesPage[] = []

const clean = async () => {
  await db.execute(sql`UPDATE artist SET merged_into = NULL
    WHERE id BETWEEN 990700 AND 990799`)
  await db.execute(sql`DELETE FROM artist WHERE id BETWEEN 990700 AND 990799`)
  await db.execute(sql`DELETE FROM music WHERE id BETWEEN 990700 AND 990799`)
  await db.execute(sql`DELETE FROM anime WHERE mal_id = 990700`)
}

/** Two spellings of one person, each with a song of one anime. */
const seed = async () => {
  await clean()
  await db.execute(sql`INSERT INTO anime (mal_id, title) VALUES (990700, 'G')`)
  await db.execute(sql`INSERT INTO staff (mal_id, name)
    VALUES (990701, 'Haru Kaze') ON CONFLICT DO NOTHING`)
  await db.execute(sql`INSERT INTO artist (id, name, mal_id) VALUES
    (${WIN}, 'Haru Kaze', 990701), (${LOSE}, 'Kaze Haru', NULL),
    (${OTHER}, 'Another One', NULL)`)
  for (const id of [WIN, LOSE]) {
    await db.execute(sql`INSERT INTO music (id, title, type)
      VALUES (${id}, 'S', 'OP')`)
    await db.execute(sql`INSERT INTO anime_music (anime_id, music_id)
      VALUES (990700, ${id})`)
    await db.execute(sql`INSERT INTO music_artist (music_id, artist_id)
      VALUES (${id}, ${id})`)
  }
  await db.execute(sql`INSERT INTO artist_external_ids
    (artist_id, mal_person_id) VALUES (${WIN}, 990701), (${LOSE}, 990701)`)
  await db.execute(sql`INSERT INTO artist_fact (artist_id, kind, value, source)
    VALUES (${LOSE}, 'genre', 'pop', 'wikidata')`)
}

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

const rows = async (query: ReturnType<typeof sql>) =>
  (await db.execute(query)).rows as Record<string, unknown>[]

const credits = async (artist: number) =>
  (
    await rows(sql`SELECT music_id FROM music_artist
      WHERE artist_id = ${artist} ORDER BY 1`)
  ).map((r) => r.music_id)

/** A saved plan, made before `change`, applied after it. */
const applyAfter = async (change: ReturnType<typeof sql>) => {
  const plan = `${out}/plan.json`
  await run(['--plan-out', plan])
  await db.execute(change)
  return (await run(['--apply', '--plan', plan])).report!
}

describe.skipIf(!RUN)('merge guards (Postgres)', () => {
  beforeAll(async () => {
    out = await mkdtemp(`${tmpdir()}/artist-guards-`)
  })
  beforeEach(seed)
  afterAll(async () => {
    await clean()
    await rm(out, { recursive: true, force: true })
  })

  test('a row renamed since the plan is not merged', async () => {
    const report = await applyAfter(
      sql`UPDATE artist SET name = 'Kaze  Haru' WHERE id = ${LOSE}`
    )
    expect(report.skipped).toEqual([{ keep: WIN, reason: `${LOSE} changed` }])
    expect(await credits(LOSE)).toEqual([LOSE])
  })

  test('a row merged elsewhere since the plan is not merged again', async () => {
    const report = await applyAfter(
      sql`UPDATE artist SET merged_into = ${OTHER} WHERE id = ${LOSE}`
    )
    expect(report.skipped).toEqual([
      { keep: WIN, reason: `${LOSE} is already merged` },
    ])
    expect(await credits(WIN)).toEqual([WIN])
  })

  test('undo of a merge that is no longer there does nothing', async () => {
    const { undoFile } = await run(['--apply'])
    await db.execute(
      sql`UPDATE artist SET merged_into = NULL WHERE id = ${LOSE}`
    )
    const result = await run(['--undo', undoFile!])
    expect(result.undo).toMatchObject({ undone: 0 })
    expect(result.undo?.skipped).toEqual([
      { keep: WIN, reason: 'the merge is not in the database' },
    ])
    expect(await credits(WIN)).toEqual([WIN, LOSE])
  })

  test('undo leaves a row that exists again and says so', async () => {
    await db.execute(sql`INSERT INTO artist_fact
      (artist_id, kind, value, source)
      VALUES (${WIN}, 'genre', 'pop', 'wikidata')`)
    // The loser's repeated fact is deleted by the merge.
    const { undoFile } = await run(['--apply'])
    await db.execute(sql`INSERT INTO artist_fact
      (artist_id, kind, value, source)
      VALUES (${LOSE}, 'genre', 'pop', 'animethemes')`)
    const result = await run(['--undo', undoFile!])
    expect(result.undo?.left).toEqual([
      expect.objectContaining({
        table: 'artist_fact',
        reason: 'a row with this key exists again',
      }),
    ])
    expect(
      await rows(sql`SELECT source FROM artist_fact WHERE artist_id = ${LOSE}`)
    ).toEqual([{ source: 'animethemes' }])
  })

  test('undo keeps an inserted row that was edited', async () => {
    const page = (id: number, name: string, members: number[] = []) => ({
      id,
      name: { main: name, native: null },
      synonyms: [],
      resources: { edges: [] },
      members: { edges: members.map((m) => ({ node: { id: m } })) },
      performances: [],
    })
    const pages = [page(1, 'Haru Kaze'), page(2, 'Another One', [1])]
    const plan = {
      merges: [],
      collabs: [],
      unlinks: [],
      doubts: [],
      members: [
        {
          group: { id: OTHER, name: 'Another One', malId: null },
          member: { id: WIN, name: 'Haru Kaze', malId: 990701 },
          source: 'animethemes',
        },
      ],
    }
    const file = `${out}/member.json`
    await Bun.write(file, JSON.stringify(plan))
    const { undoFile, report } = await run(['--apply', '--plan', file], {
      pages,
    })
    expect(report).toMatchObject({ members: 1 })
    await db.execute(sql`UPDATE artist_member SET source = 'edited'
      WHERE group_id = ${OTHER}`)
    const result = await run(['--undo', undoFile!])
    expect(result.undo?.left).toEqual([
      expect.objectContaining({ reason: 'the inserted row was edited' }),
    ])
    expect(
      await rows(sql`SELECT member_id, source FROM artist_member
        WHERE group_id = ${OTHER}`)
    ).toEqual([{ member_id: WIN, source: 'edited' }])
  })

  test('undo does not move a credit onto a key that is taken', async () => {
    const { undoFile } = await run(['--apply'])
    await db.execute(sql`INSERT INTO music_artist (music_id, artist_id)
      VALUES (${LOSE}, ${LOSE})`)
    const result = await run(['--undo', undoFile!])
    expect(result.undo?.left).toEqual([
      expect.objectContaining({
        table: 'music_artist',
        reason: 'the old key is taken',
      }),
    ])
    expect(await credits(LOSE)).toEqual([LOSE])
    expect(await credits(WIN)).toEqual([WIN, LOSE])
  })

  test('an apply sweeps credits already left on hidden rows', async () => {
    await db.execute(
      sql`UPDATE artist SET merged_into = ${WIN} WHERE id = ${OTHER}`
    )
    await db.execute(sql`INSERT INTO music_artist (music_id, artist_id)
      VALUES (${LOSE}, ${OTHER})`)
    const result = await run(['--apply'])
    expect(result.report).toMatchObject({ swept: 1 })
    expect(await credits(OTHER)).toEqual([])
  })

  test('the intent is on disk before the transaction commits', async () => {
    const seen: { lines: string; hidden: unknown }[] = []
    const before = new Set(await readdir(out))
    await run(['--apply'], {
      onIntent: async () => {
        const file = (await readdir(out)).find(
          (f) => f.endsWith('.jsonl') && !before.has(f)
        )!
        // Read on another connection: the merge is not visible yet.
        const [row] = await rows(
          sql`SELECT merged_into FROM artist WHERE id = ${LOSE}`
        )
        seen.push({
          lines: await readFile(`${out}/${file}`, 'utf8'),
          hidden: row!.merged_into,
        })
      },
    })
    expect(seen).toHaveLength(1)
    expect(seen[0]!.hidden).toBeNull()
    expect(seen[0]!.lines).toContain('"type":"intent"')
    expect(seen[0]!.lines).not.toContain('"type":"done"')
  })
})
