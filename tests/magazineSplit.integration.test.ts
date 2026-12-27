import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { CONFIG } from '../src/config/config.js'
import { db } from '../src/libs/db.js'
import { loadTargets } from '../src/libs/entity-facts/load.js'
import { writeRecords } from '../src/libs/entity-facts/write.js'
import { PROMOTION_PLAN } from '../src/libs/promotion.js'
import { processMalManga } from '../src/processors/malManga.js'
import { jikanRepository } from '../src/repositories/jikan.js'
import { malMangaRepository } from '../src/repositories/malManga.js'
import { malProducerRepository } from '../src/repositories/malProducer.js'

// Writes rows: only ever against a scratch database.
const RUN =
  Boolean(process.env.RUN_DB_TESTS) &&
  new URL(CONFIG.DATABASE_URL).pathname.startsWith('/scratch')

const MANGA = 990100
const MAG_ONLY = 990101
const SHARED = 990102
const ANIME = 990100

const rows = async <T>(query: string) =>
  (await db.execute(sql.raw(query))).rows as T[]

const importManga = (names: [number, string][]) =>
  malMangaRepository.saveMalManga([
    processMalManga(
      {
        mangaId: MANGA,
        node: {
          title: 'Split Manga',
          serialization: names.map(([id, name]) => ({ node: { id, name } })),
        },
      } as never,
      {} as never
    ),
  ])

const importCompanies = async (ids: number[]) => {
  await malProducerRepository.saveMalProducer(
    ids.map((producerId) => ({
      producerId,
      logo: null,
      established: '1999',
      about: 'A company.',
    }))
  )
  await jikanRepository.saveProducer(
    ids.map((malId) => ({
      producer: { malId, about: 'A company.' },
      producerMedia: [],
      titles: [{ producerId: malId, type: 'Default', title: 'Company Inc' }],
    }))
  )
}

const companyData = (id: number) =>
  rows<{ about: string | null; titles: number }>(
    `SELECT about, (SELECT count(*)::int FROM producer_title t
       WHERE t.producer_id = p.mal_id AND t.title = 'Company Inc') AS titles
     FROM producer p WHERE mal_id = ${id}`
  )

const targetIds = async (kind: 'studio' | 'magazine') =>
  (await loadTargets(db, kind))
    .map((t) => t.id)
    .filter((id) => id === MAG_ONLY || id === SHARED)

const clean = async () => {
  for (const table of ['manga_producer', 'anime_producer', 'producer_title'])
    await db.execute(
      sql.raw(`DELETE FROM ${table} WHERE producer_id >= ${MAG_ONLY}`)
    )
  await db.execute(sql.raw(`DELETE FROM producer WHERE mal_id >= ${MAG_ONLY}`))
  await db.execute(sql.raw(`DELETE FROM manga WHERE mal_id = ${MANGA}`))
  await db.execute(sql.raw(`DELETE FROM anime WHERE mal_id = ${ANIME}`))
}

describe.skipIf(!RUN)('studio and magazine split', () => {
  beforeAll(async () => {
    await clean()
    await db.execute(sql.raw('DELETE FROM magazine WHERE mal_id >= 990101'))
    await db.execute(
      sql.raw(`INSERT INTO anime (mal_id, title) VALUES (${ANIME}, 'Split')`)
    )
    await db.execute(
      sql.raw(`INSERT INTO producer (mal_id) VALUES (${SHARED})`)
    )
    await db.execute(
      sql.raw(`INSERT INTO anime_producer (anime_id, producer_id, role)
        VALUES (${ANIME}, ${SHARED}, 'studio')`)
    )
  })
  afterAll(clean)

  test('the manga import writes the magazine and what it wrote before', async () => {
    await importManga([
      [MAG_ONLY, 'Weekly One'],
      [SHARED, 'Weekly Two'],
    ])
    await importManga([[MAG_ONLY, 'Weekly One Renamed']])
    expect(
      await rows(`SELECT mal_id, name FROM magazine
        WHERE mal_id >= 990101 ORDER BY 1`)
    ).toEqual([
      { mal_id: MAG_ONLY, name: 'Weekly One Renamed' },
      { mal_id: SHARED, name: 'Weekly Two' },
    ])
    const [before] = await rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM manga_producer mp
       JOIN producer_title t ON t.producer_id = mp.producer_id
       WHERE mp.manga_id = ${MANGA} AND t.type = 'Default'
         AND t.title LIKE 'Weekly%'`
    )
    expect(before!.n).toBeGreaterThanOrEqual(2)
  })

  test('company importers give a magazine-only id no company data', async () => {
    await importCompanies([MAG_ONLY, SHARED])
    expect(await companyData(MAG_ONLY)).toEqual([{ about: null, titles: 0 }])
    expect(await companyData(SHARED)).toEqual([
      { about: 'A company.', titles: 1 },
    ])
    expect(
      await rows('SELECT name FROM magazine WHERE name = $$Company Inc$$')
    ).toEqual([])
  })

  test('a shared number is a studio and a magazine, each on its own side', async () => {
    expect(await targetIds('studio')).toEqual([SHARED])
    expect(await targetIds('magazine')).toEqual([MAG_ONLY, SHARED])
    const target = (await loadTargets(db, 'magazine')).find(
      (t) => t.id === SHARED
    )!
    expect(target.name).toBe('Weekly Two')
    await writeRecords(
      {
        records: [
          {
            kind: 'magazine',
            target,
            draft: {
              columns: { country: 'JP' },
              facts: [{ kind: 'alias', value: 'W2', source: 'wikidata' }],
              ids: [{ source: 'wikidata', value: 'Q990102' }],
              links: [],
            },
          },
        ],
        members: [],
        links: [],
        stats: {},
      },
      db,
      false
    )
    expect(
      await rows(`SELECT m.country, f.value AS alias, e.value AS item,
          p.country AS company,
          (SELECT count(*)::int FROM producer_fact x
            WHERE x.producer_id = m.mal_id) AS company_facts
        FROM magazine m
        JOIN magazine_fact f ON f.magazine_id = m.mal_id
        JOIN magazine_external_id e ON e.magazine_id = m.mal_id
        JOIN producer p ON p.mal_id = m.mal_id
        WHERE m.mal_id = ${SHARED}`)
    ).toEqual([
      {
        country: 'JP',
        alias: 'W2',
        item: 'Q990102',
        company: null,
        company_facts: 0,
      },
    ])
  })

  test('without the tables everything behaves as before', async () => {
    await db.execute(sql.raw('ALTER TABLE magazine RENAME TO magazine_off'))
    try {
      await importManga([[MAG_ONLY, 'Weekly Again']])
      await importCompanies([MAG_ONLY])
      expect((await companyData(MAG_ONLY))[0]!.about).toBe('A company.')
      expect(await targetIds('magazine')).toEqual([])
      expect(await targetIds('studio')).toEqual([])
    } finally {
      await db.execute(sql.raw('ALTER TABLE magazine_off RENAME TO magazine'))
    }
  })
})

test('promotion writes a magazine before its satellites', () => {
  const tables = PROMOTION_PLAN.map((step) => step.table)
  const at = tables.indexOf('magazine')
  expect(at).toBeGreaterThan(-1)
  for (const table of [
    'magazine_fact',
    'magazine_external_link',
    'magazine_external_id',
  ])
    expect(tables.indexOf(table)).toBeGreaterThan(at)
})
