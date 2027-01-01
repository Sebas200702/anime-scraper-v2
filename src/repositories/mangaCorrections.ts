import { inArray, sql } from 'drizzle-orm'
import type { db } from '../libs/db.js'
import { cleanTitle, findWrongDates } from '../libs/manga-metadata/index.js'
import { manga } from '../schemas/manga.js'
import { mangaChapterInfo } from '../schemas/mangaMetadata.js'
import { chunk } from '../utils/chunk.js'

type Executor = Pick<typeof db, 'select' | 'execute'>

/** What is left of one stored chapter once its false data is taken out. */
export interface ChapterCorrection {
  readonly mangaId: number
  readonly number: string
  readonly title: string | null
  readonly hasWrongDate: boolean
  readonly hasWrongTitle: boolean
}

/** Works out, without writing, the false dates and titles of these works. */
export const findCorrections = async (
  executor: Executor,
  mangaIds: readonly number[]
): Promise<ChapterCorrection[]> => {
  if (mangaIds.length === 0) return []
  const stored = await executor
    .select({
      mangaId: mangaChapterInfo.mangaId,
      number: mangaChapterInfo.number,
      title: mangaChapterInfo.title,
      publishedAt: mangaChapterInfo.publishedAt,
    })
    .from(mangaChapterInfo)
    .where(inArray(mangaChapterInfo.mangaId, [...mangaIds]))
  const starts = await executor
    .select({
      id: manga.malId,
      start: sql<string | null>`${manga.publishedFrom}::date::text`,
    })
    .from(manga)
    .where(inArray(manga.malId, [...mangaIds]))
  const startOf = new Map(starts.map(({ id, start }) => [id, start]))
  const works = Map.groupBy(stored, ({ mangaId }) => mangaId)
  return [...works].flatMap(([mangaId, rows]) => {
    const dated = rows.flatMap(({ number, publishedAt }) =>
      publishedAt ? [{ number: Number(number), publishedAt }] : []
    )
    const wrong = new Set(
      findWrongDates(dated, startOf.get(mangaId) ?? undefined)
    )
    return rows.flatMap(({ number, title: before }) => {
      const title = before === null ? null : cleanTitle(before, number)
      const hasWrongDate = wrong.has(Number(number))
      const hasWrongTitle = title !== before
      return hasWrongDate || hasWrongTitle
        ? [{ mangaId, number, title, hasWrongDate, hasWrongTitle }]
        : []
    })
  })
}

/** Writes the corrections; `updated_at` moves so an export carries them. */
export const saveCorrections = async (
  executor: Executor,
  corrections: readonly ChapterCorrection[]
): Promise<void> => {
  for (const batch of chunk([...corrections], 5_000)) {
    const rows = JSON.stringify(
      batch.map(({ mangaId, number, title, hasWrongDate }) => ({
        manga_id: mangaId,
        number,
        title,
        undated: hasWrongDate,
      }))
    )
    await executor.execute(sql`
      UPDATE manga_chapter_info t
      SET title = s.title,
          published_at = CASE WHEN s.undated THEN NULL ELSE t.published_at END,
          published_by = CASE WHEN s.undated THEN NULL ELSE t.published_by END,
          published_official = t.published_official AND NOT s.undated,
          updated_at = now()
      FROM jsonb_to_recordset(${rows}::jsonb)
        AS s(manga_id int, number numeric, title text, undated boolean)
      WHERE t.manga_id = s.manga_id AND t.number = s.number
    `)
  }
}
