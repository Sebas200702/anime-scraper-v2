import { eq, sql } from 'drizzle-orm'
import { manga, mangaTitleSynonym } from '../../schemas/manga.js'
import { mangaChapter, mangaChapterSource } from '../../schemas/mangaChapter.js'
import { db as defaultDb } from '../db.js'
import type { MangaStore } from './registry.js'
import type { NormalizedMangaChapter } from './types.js'

type Db = typeof defaultDb

const MAX_SYNONYMS = 20

const excluded = (column: { name: string }) =>
  sql`excluded.${sql.identifier(column.name)}`

const isUndefinedTableError = (error: unknown): boolean => {
  const record = error as { code?: unknown; cause?: { code?: unknown } } | null
  return record?.code === '42P01' || record?.cause?.code === '42P01'
}

/**
 * Postgres-backed `MangaStore`.
 *
 * Chapters upsert on `(manga_id, language, number)` and sources on
 * `(chapter_id, provider)`, so a refresh rewrites in place and never
 * duplicates. anidev owns the DDL; this only writes through the mirror.
 */
export const createMangaDbStore = (db: Db = defaultDb): MangaStore => ({
  async loadContext(malId) {
    const [row] = await db
      .select({
        title: manga.title,
        titleEnglish: manga.titleEnglish,
        titleJapanese: manga.titleJapanese,
      })
      .from(manga)
      .where(eq(manga.malId, malId))
      .limit(1)
    if (!row) return { status: 'missing' }

    let synonyms: string[] = []
    try {
      const rows = await db
        .select({ title: mangaTitleSynonym.title })
        .from(mangaTitleSynonym)
        .where(eq(mangaTitleSynonym.mangaId, malId))
        .limit(MAX_SYNONYMS)
      synonyms = rows.map((entry) => entry.title)
    } catch (error) {
      if (!isUndefinedTableError(error)) throw error
    }

    const titles = [row.title, row.titleEnglish, row.titleJapanese, ...synonyms]
    return {
      status: 'found',
      titles: titles.filter((title): title is string => Boolean(title)),
    }
  },

  async persist(malId, chapters: readonly NormalizedMangaChapter[]) {
    if (chapters.length === 0) return 0
    const chapterRows = await db
      .insert(mangaChapter)
      .values(
        chapters.map(({ language, number, title }) => ({
          mangaId: malId,
          language,
          number,
          title,
        }))
      )
      .onConflictDoUpdate({
        target: [
          mangaChapter.mangaId,
          mangaChapter.language,
          mangaChapter.number,
        ],
        set: {
          title: sql`coalesce(${excluded(mangaChapter.title)}, ${mangaChapter.title})`,
        },
      })
      .returning({
        id: mangaChapter.id,
        language: mangaChapter.language,
        number: mangaChapter.number,
      })

    const idByKey = new Map(
      chapterRows.map((row) => [
        `${row.language}\0${Number(row.number)}`,
        row.id,
      ])
    )
    const sourceRows = chapters.flatMap((chapter) => {
      const chapterId = idByKey.get(
        `${chapter.language}\0${Number(chapter.number)}`
      )
      if (chapterId === undefined) return []
      return chapter.sources.map((source) => ({
        chapterId,
        provider: source.provider,
        ref: source.ref,
        pageCount: source.pageCount,
        groupName: source.groupName,
        priority: source.priority,
      }))
    })
    if (sourceRows.length > 0) {
      await db
        .insert(mangaChapterSource)
        .values(sourceRows)
        .onConflictDoUpdate({
          target: [mangaChapterSource.chapterId, mangaChapterSource.provider],
          set: {
            ref: excluded(mangaChapterSource.ref),
            pageCount: excluded(mangaChapterSource.pageCount),
            groupName: excluded(mangaChapterSource.groupName),
            priority: excluded(mangaChapterSource.priority),
            scrapedAt: sql`now()`,
          },
        })
    }
    return chapterRows.length
  },
})
