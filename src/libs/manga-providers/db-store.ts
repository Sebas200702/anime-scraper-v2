import { and, eq, inArray, notExists, notInArray, sql } from 'drizzle-orm'
import { manga, mangaTitleSynonym } from '../../schemas/manga.js'
import { mangaChapter, mangaChapterSource } from '../../schemas/mangaChapter.js'
import { mangaExternalIds } from '../../schemas/mangaExternal.js'
import { mangaPublicationInfo } from '../../schemas/mangaMetadata.js'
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
        year: manga.year,
        type: manga.type,
        status: manga.status,
        chapters: manga.chapters,
        isAdult: manga.isAdult,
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

    let anilistId: number | undefined
    let mangadexId: string | undefined
    let mangaupdatesId: number | undefined
    let mangabakaId: number | undefined
    try {
      const rows = await db
        .select({
          anilistId: mangaExternalIds.anilistId,
          mangadexId: mangaExternalIds.mangadexId,
          mangaupdatesId: mangaExternalIds.mangaupdatesId,
          mangabakaId: mangaExternalIds.mangabakaId,
        })
        .from(mangaExternalIds)
        .where(eq(mangaExternalIds.mangaId, malId))
        .limit(1)
      const ext = Array.isArray(rows) ? rows[0] : undefined
      if (typeof ext?.anilistId === 'number' && ext.anilistId > 0) {
        anilistId = ext.anilistId
      }
      if (typeof ext?.mangadexId === 'string' && ext.mangadexId.trim() !== '') {
        mangadexId = ext.mangadexId.trim()
      }
      if (typeof ext?.mangaupdatesId === 'number' && ext.mangaupdatesId > 0) {
        mangaupdatesId = ext.mangaupdatesId
      }
      if (typeof ext?.mangabakaId === 'number' && ext.mangabakaId > 0) {
        mangabakaId = ext.mangabakaId
      }
    } catch (error) {
      if (!isUndefinedTableError(error)) throw error
    }

    const chapterCandidates: number[] = []
    if (
      typeof row.chapters === 'number' &&
      Number.isFinite(row.chapters) &&
      row.chapters > 0
    ) {
      chapterCandidates.push(row.chapters)
    }

    try {
      const rows = await db
        .select({
          latestChapter: mangaPublicationInfo.latestChapter,
          totalChapters: mangaPublicationInfo.totalChapters,
        })
        .from(mangaPublicationInfo)
        .where(eq(mangaPublicationInfo.mangaId, malId))
        .limit(1)
      const pub = Array.isArray(rows) ? rows[0] : undefined
      if (
        typeof pub?.totalChapters === 'number' &&
        Number.isFinite(pub.totalChapters) &&
        pub.totalChapters > 0
      ) {
        chapterCandidates.push(pub.totalChapters)
      }
      const latestNum =
        pub?.latestChapter !== undefined && pub?.latestChapter !== null
          ? Number(pub.latestChapter)
          : Number.NaN
      if (Number.isFinite(latestNum) && latestNum > 0) {
        chapterCandidates.push(latestNum)
      }
    } catch (error) {
      if (!isUndefinedTableError(error)) throw error
    }

    const expectedChapters =
      chapterCandidates.length > 0 ? Math.max(...chapterCandidates) : undefined

    const titles = [row.title, row.titleEnglish, row.titleJapanese, ...synonyms]
    return {
      status: 'found',
      ...(anilistId !== undefined ? { anilistId } : {}),
      ...(mangadexId !== undefined ? { mangadexId } : {}),
      ...(mangaupdatesId !== undefined ? { mangaupdatesId } : {}),
      ...(mangabakaId !== undefined ? { mangabakaId } : {}),
      ...(typeof row.year === 'number' && row.year > 0
        ? { year: row.year }
        : {}),
      ...(typeof row.type === 'string' && row.type.trim() !== ''
        ? { type: row.type }
        : {}),
      ...(typeof row.status === 'string' && row.status.trim() !== ''
        ? { publicationStatus: row.status }
        : {}),
      ...(expectedChapters !== undefined ? { expectedChapters } : {}),
      ...(typeof row.isAdult === 'boolean' ? { isAdult: row.isAdult } : {}),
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

  async pruneIncompatibleSources(malId, allowedProviders) {
    const chapterIdsSubquery = db
      .select({ id: mangaChapter.id })
      .from(mangaChapter)
      .where(eq(mangaChapter.mangaId, malId))

    const sourceCondition =
      allowedProviders.length > 0
        ? and(
            inArray(mangaChapterSource.chapterId, chapterIdsSubquery),
            notInArray(mangaChapterSource.provider, [...allowedProviders])
          )
        : inArray(mangaChapterSource.chapterId, chapterIdsSubquery)

    const deletedSources = await db
      .delete(mangaChapterSource)
      .where(sourceCondition)
      .returning({ chapterId: mangaChapterSource.chapterId })

    await db.delete(mangaChapter).where(
      and(
        eq(mangaChapter.mangaId, malId),
        notExists(
          db
            .select({ one: sql`1` })
            .from(mangaChapterSource)
            .where(eq(mangaChapterSource.chapterId, mangaChapter.id))
        )
      )
    )

    return deletedSources.length
  },
})
