import { describe, expect, test } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import { createMangaDbStore } from '../src/libs/manga-providers/db-store.js'
import type { db as defaultDb } from '../src/libs/db.js'
import {
  mangaChapter,
  mangaChapterSource,
} from '../src/schemas/mangaChapter.js'

type Db = typeof defaultDb

interface InsertCall {
  readonly table: unknown
  readonly rows: Record<string, unknown>[]
  readonly conflict: { target: unknown[]; set: Record<string, unknown> }
}

const dialect = new PgDialect()

/** Minimal drizzle stand-in: queued select results, recorded inserts. */
const fakeDb = (selects: unknown[][], chapterIds: Record<string, number>) => {
  const inserts: InsertCall[] = []
  const queue = [...selects]
  const db = {
    select: () => {
      const rows = queue.shift()
      const chain: Record<string, unknown> = {}
      chain.from = () => chain
      chain.where = () => chain
      chain.limit = () =>
        rows instanceof Error ? Promise.reject(rows) : Promise.resolve(rows)
      return chain
    },
    insert: (table: unknown) => {
      const call: Partial<InsertCall> & { rows?: Record<string, unknown>[] } = {
        table,
      }
      const chain = {
        values: (rows: Record<string, unknown>[]) => {
          call.rows = rows
          return chain
        },
        onConflictDoUpdate: (conflict: InsertCall['conflict']) => {
          inserts.push({ ...call, conflict } as InsertCall)
          return chain
        },
        returning: () =>
          Promise.resolve(
            (call.rows ?? []).map((row) => ({
              id: chapterIds[`${row.language}\0${row.number}`] ?? 0,
              language: row.language,
              number: row.number,
            }))
          ),
        then: (resolve: (value: unknown) => void) => resolve(undefined),
      }
      return chain
    },
  }
  return { db: db as unknown as Db, inserts }
}

describe('createMangaDbStore.loadContext', () => {
  test('missing manga row', async () => {
    const { db } = fakeDb([[]], {})
    expect(await createMangaDbStore(db).loadContext(1)).toEqual({
      status: 'missing',
    })
  })

  test('collects titles, metadata, external ids and expectedChapters', async () => {
    const { db } = fakeDb(
      [
        [
          {
            title: 'Chainsaw Man',
            titleEnglish: null,
            titleJapanese: 'CSM-JA',
            year: 2018,
            type: 'manga',
            status: 'finished',
            chapters: 97,
            isAdult: false,
          },
        ],
        [{ title: 'Chensô Man' }],
        [
          {
            anilistId: 105778,
            mangadexId: 'a77742b1-befd-49a4-bff5-1ad4e6b0ef7b',
            mangaupdatesId: 151847,
            mangabakaId: 42,
          },
        ],
        [{ latestChapter: '102.00', totalChapters: 100 }],
      ],
      {}
    )
    expect(await createMangaDbStore(db).loadContext(1)).toEqual({
      status: 'found',
      anilistId: 105778,
      mangadexId: 'a77742b1-befd-49a4-bff5-1ad4e6b0ef7b',
      mangaupdatesId: 151847,
      mangabakaId: 42,
      year: 2018,
      type: 'manga',
      publicationStatus: 'finished',
      expectedChapters: 102,
      isAdult: false,
      titles: ['Chainsaw Man', 'CSM-JA', 'Chensô Man'],
    })
  })

  test('tolerates missing optional tables (42P01) but not other errors', async () => {
    const row = {
      title: 'A',
      titleEnglish: null,
      titleJapanese: null,
      year: null,
      type: null,
      status: null,
      chapters: null,
      isAdult: null,
    }
    const missing = Object.assign(new Error('x'), { code: '42P01' })
    expect(
      await createMangaDbStore(
        fakeDb(
          [[row], missing as never, missing as never, missing as never],
          {}
        ).db
      ).loadContext(1)
    ).toEqual({ status: 'found', titles: ['A'] })

    const other = Object.assign(new Error('boom'), { code: '08006' })
    await expect(
      createMangaDbStore(fakeDb([[row], other as never], {}).db).loadContext(1)
    ).rejects.toThrow('boom')
  })
})

describe('createMangaDbStore.persist', () => {
  const chapters = [
    {
      language: 'en',
      number: '1',
      title: 'Dog & Chainsaw',
      sources: [
        {
          provider: 'mangadex',
          ref: 'm1',
          pageCount: 55,
          groupName: 'G',
          priority: 10,
        },
        {
          provider: 'weebcentral',
          ref: 'w1',
          pageCount: null,
          groupName: null,
          priority: 0,
        },
      ],
    },
    {
      language: 'es',
      number: '10.5',
      title: null,
      sources: [
        {
          provider: 'mangadex',
          ref: 'm2',
          pageCount: null,
          groupName: null,
          priority: 10,
        },
      ],
    },
  ]

  test('batch-upserts chapters then sources keyed on the unique indexes', async () => {
    const { db, inserts } = fakeDb([], {
      'en\x001': 11,
      'es\x0010.5': 12,
    })
    const written = await createMangaDbStore(db).persist(42, chapters)

    expect(written).toBe(2)
    expect(inserts).toHaveLength(2)
    const [chapterInsert, sourceInsert] = inserts

    expect(chapterInsert?.table).toBe(mangaChapter)
    expect(chapterInsert?.rows).toEqual([
      { mangaId: 42, language: 'en', number: '1', title: 'Dog & Chainsaw' },
      { mangaId: 42, language: 'es', number: '10.5', title: null },
    ])
    expect(chapterInsert?.conflict.target).toEqual([
      mangaChapter.mangaId,
      mangaChapter.language,
      mangaChapter.number,
    ])
    expect(Object.keys(chapterInsert?.conflict.set ?? {})).toEqual(['title'])

    expect(sourceInsert?.table).toBe(mangaChapterSource)
    expect(sourceInsert?.rows).toEqual([
      {
        chapterId: 11,
        provider: 'mangadex',
        ref: 'm1',
        pageCount: 55,
        groupName: 'G',
        priority: 10,
      },
      {
        chapterId: 11,
        provider: 'weebcentral',
        ref: 'w1',
        pageCount: null,
        groupName: null,
        priority: 0,
      },
      {
        chapterId: 12,
        provider: 'mangadex',
        ref: 'm2',
        pageCount: null,
        groupName: null,
        priority: 10,
      },
    ])
    expect(sourceInsert?.conflict.target).toEqual([
      mangaChapterSource.chapterId,
      mangaChapterSource.provider,
    ])
    expect(Object.keys(sourceInsert?.conflict.set ?? {}).sort()).toEqual([
      'groupName',
      'pageCount',
      'priority',
      'ref',
      'scrapedAt',
    ])
    const sql = dialect.sqlToQuery(
      sourceInsert?.conflict.set.ref as Parameters<typeof dialect.sqlToQuery>[0]
    ).sql
    expect(sql).toBe('excluded."ref"')
  })

  test('numeric ids returned as 10.50 still map back to the chapter', async () => {
    const { db, inserts } = fakeDb([], {})
    const store = createMangaDbStore({
      ...db,
      insert: (table: unknown) => {
        const chain = (db as unknown as { insert: (t: unknown) => any }).insert(
          table
        )
        const original = chain.returning
        chain.returning = () =>
          original().then((rows: { number: string }[]) =>
            rows.map((row) => ({ ...row, id: 7, number: '10.50' }))
          )
        return chain
      },
    } as unknown as Db)
    await store.persist(1, [chapters[1] as (typeof chapters)[number]])
    expect(inserts[1]?.rows[0]?.chapterId).toBe(7)
  })

  test('nothing to write is a no-op', async () => {
    const { db, inserts } = fakeDb([], {})
    expect(await createMangaDbStore(db).persist(1, [])).toBe(0)
    expect(inserts).toHaveLength(0)
  })
})
