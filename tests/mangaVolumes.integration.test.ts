import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { db } from '../src/libs/db.js'
import type { ChapterInfoRow } from '../src/libs/manga-metadata/index.js'
import { mangaMetadataRepository } from '../src/repositories/mangaMetadata.js'
import { createWikiVolumesStore } from '../src/repositories/mangaWikiVolumes.js'

/** Against Postgres (RUN_DB_TESTS=1). */
const RUN = Boolean(process.env.RUN_DB_TESTS)
const MANGA = 990501

const chapter = (number: string, volume: string | null): ChapterInfoRow => ({
  number,
  volume,
  title: null,
  titleNative: null,
  publishedAt: null,
  publishedOfficial: false,
  publishedBy: null,
  pageCount: null,
  sources: ['mangadex'],
})

const save = (chapters: ChapterInfoRow[]) =>
  mangaMetadataRepository.saveMangaMetadata([
    { mangaId: MANGA, ids: {}, chapters, volumes: [], publication: null },
  ])

const stored = async () => {
  const { rows } = await db.execute<{
    number: string
    volume: string | null
    sources: string[]
  }>(sql`SELECT number, volume, sources FROM manga_chapter_info
         WHERE manga_id = ${MANGA} ORDER BY number`)
  return rows.map(({ number, volume, sources }) => [
    Number(number),
    volume === null ? null : Number(volume),
    sources.includes('volume-inferred'),
  ])
}

const SERIES = MANGA + 1

const cleanup = async () => {
  // Not every schema deletes the external ids with the work.
  await db.execute(
    sql`DELETE FROM manga_external_ids WHERE manga_id IN (${MANGA}, ${SERIES})`
  )
  await db.execute(sql`DELETE FROM manga WHERE mal_id IN (${MANGA}, ${SERIES})`)
}

describe.skipIf(!RUN)('stored chapter volumes (Postgres)', () => {
  beforeAll(async () => {
    await cleanup()
    await db.execute(
      sql`INSERT INTO manga (mal_id, title) VALUES (${MANGA}, 'T')`
    )
  })
  afterAll(cleanup)

  test('fills a special, redoes it, and lets a source replace it', async () => {
    await save([chapter('1', '1'), chapter('1.5', null), chapter('2', '2')])
    expect(await stored()).toEqual([
      [1, 1, false],
      [1.5, 1, true],
      [2, 2, false],
    ])
    // Chapter 1 is missing from this run: its stored volume still counts.
    await save([chapter('1.5', null), chapter('2', '2')])
    expect((await stored())[1]).toEqual([1.5, 1, true])
    await save([chapter('1.5', '2')])
    expect((await stored())[1]).toEqual([1.5, 2, false])
  })

  test('a Wikipedia volume stays when a release says another', async () => {
    const store = createWikiVolumesStore(db)
    expect(
      await store.save(
        MANGA,
        new Map([
          [1, 1],
          [2, 1],
          [3, 2],
        ])
      )
    ).toBe(3)
    expect(
      await store.save(
        MANGA,
        new Map([
          [1, 1],
          [2, 1],
          [3, 2],
        ])
      )
    ).toBe(0)
    await save([chapter('2', '2'), chapter('3', null)])
    expect(await stored()).toEqual([
      [1, 1, false],
      [1.5, 1, true],
      [2, 1, false],
      [3, 2, false],
    ])
    // Its own volumes are no evidence for the next reading of the list.
    expect((await store.load([MANGA])).get(MANGA)?.reported.size).toBe(0)
  })

  test('a pilot does not keep the chapters of the series it shares an id with', async () => {
    await cleanup()
    await db.execute(
      sql`INSERT INTO manga (mal_id, title) VALUES (${MANGA}, 'P'), (${SERIES}, 'S')`
    )
    const saveAs = (mangaId: number, source: string) =>
      mangaMetadataRepository.saveMangaMetadata([
        {
          mangaId,
          ids: { mangaupdatesId: 990501990501 },
          chapters: [
            {
              ...chapter('1', null),
              sources: [source],
              title: 'Chapter 1',
              publishedAt: '2020-01-01',
            },
          ],
          volumes: [],
          publication: null,
        },
      ])
    await saveAs(SERIES, 'mangadex')
    await saveAs(MANGA, 'mangaupdates')
    expect(await stored()).toEqual([])
    const { rows } = await db.execute(
      sql`SELECT title FROM manga_chapter_info WHERE manga_id = ${SERIES}`
    )
    expect(rows).toEqual([{ title: null }])
  })
})
