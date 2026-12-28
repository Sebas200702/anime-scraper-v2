import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import { db } from '../../src/libs/db.js'
import { runRefresh } from '../../src/libs/enrich-refresh/runner.js'
import { createState } from '../../src/libs/enrich-refresh/state.js'
import { artistImagesStep } from '../../src/libs/enrich-refresh/steps/artists.js'
import { entityStep } from '../../src/libs/enrich-refresh/steps/entity.js'
import {
  magazineLogosStep,
  studioLogosStep,
} from '../../src/libs/enrich-refresh/steps/logos.js'
import { wikidataStep } from '../../src/libs/enrich-refresh/steps/wikidata.js'
import { hasTable } from '../../src/libs/images/artists/store.js'

/** Every step against its real queries, with providers that know nothing. */
const RUN = Boolean(process.env.RUN_DB_TESTS)
const ID = 990601
const client = { query: async () => ({ results: { bindings: [] } }) }

const cleanup = async () => {
  await db.execute(sql`DELETE FROM ingest.task WHERE source = 'enrichRefresh'`)
  for (const [table, key] of [
    ['artist', 'id'],
    ['staff', 'mal_id'],
    ['character', 'mal_id'],
    ['producer', 'mal_id'],
    ['magazine', 'mal_id'],
  ])
    await db.execute(sql.raw(`DELETE FROM "${table}" WHERE ${key} = ${ID}`))
}

describe.skipIf(!RUN)('enrich refresh steps (Postgres)', () => {
  let pages: string
  /** Dropped afterwards only if this run made it. */
  let madeLogoTable = false
  beforeAll(async () => {
    await cleanup()
    // An app table the scraper does not mirror; only the ids are read here.
    madeLogoTable = !(await hasTable('magazine_media'))
    if (madeLogoTable)
      await db.execute(sql`CREATE TABLE magazine_media (
        magazine_id integer, media_type text)`)
    await db.execute(sql`INSERT INTO staff (mal_id, name) VALUES (${ID}, 'S')`)
    await db.execute(
      sql`INSERT INTO character (mal_id, name) VALUES (${ID}, 'C')`
    )
    await db.execute(sql`INSERT INTO producer (mal_id) VALUES (${ID})`)
    await db.execute(sql`INSERT INTO artist (id, name, mal_id)
      VALUES (${ID}, 'A', ${ID})`)
    await db.execute(
      sql`INSERT INTO magazine (mal_id, name) VALUES (${ID}, 'M')`
    )
    pages = await mkdtemp(join(tmpdir(), 'pages-'))
    await writeFile(
      join(pages, 'artists-100-page-0001.json'),
      JSON.stringify({ data: { artistPagination: { data: [] } } })
    )
  })
  afterAll(async () => {
    await cleanup()
    if (madeLogoTable) await db.execute(sql`DROP TABLE magazine_media`)
    await rm(pages, { recursive: true, force: true })
  })

  test('each one runs and marks what it tried', async () => {
    const offline = spyOn(globalThis, 'fetch').mockRejectedValue(
      new Error('no network in tests')
    )
    const steps = [
      ...(['staff', 'character', 'producer', 'artist'] as const).map((k) =>
        wikidataStep(db, client, k)
      ),
      ...(['staff', 'artist', 'character', 'studio', 'magazine'] as const).map(
        (k) => entityStep(db, client, k, async () => [])
      ),
      artistImagesStep(db, async () => pages),
      studioLogosStep(),
      magazineLogosStep(),
    ]
    const report = await runRefresh(steps, { state: createState(db) })
    offline.mockRestore()
    expect(report.filter((r) => r.error || r.failed)).toEqual([])
    expect(report.every((r) => r.left === 0)).toBe(true)
  })
})
