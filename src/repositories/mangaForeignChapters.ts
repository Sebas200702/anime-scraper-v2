import { type SQL, sql } from 'drizzle-orm'
import type { db } from '../libs/db.js'

type Executor = Pick<typeof db, 'execute'>

const idList = (mangaIds: readonly number[]) =>
  sql`SELECT jsonb_array_elements_text(${JSON.stringify(mangaIds)}::jsonb)::int`

/**
 * Chapters stored under a work that are of another one:
 *
 * - MangaUpdates keeps one entry for a series and its sequel or pilot. Of the
 *   works that share it, the chapters are of the one MangaDex confirms.
 * - A finished one-shot of one chapter cannot have a series of them.
 */
const foreignChapters = (mangaIds: readonly number[]): SQL => sql`
  WITH ids AS MATERIALIZED (${idList(mangaIds)} AS id),
  shared AS MATERIALIZED (
    SELECT mine.manga_id, other.manga_id AS other_id
    FROM manga_external_ids mine
    JOIN manga_external_ids other
      ON other.mangaupdates_id = mine.mangaupdates_id
      AND other.manga_id <> mine.manga_id
    WHERE mine.manga_id IN (SELECT id FROM ids)
  ),
  copies AS MATERIALIZED (
    SELECT DISTINCT manga_id FROM shared
    WHERE EXISTS (
      SELECT 1 FROM manga_chapter_info theirs
      WHERE theirs.manga_id = other_id AND 'mangadex' = ANY(theirs.sources)
    ) AND NOT EXISTS (
      SELECT 1 FROM manga_chapter_info own
      WHERE own.manga_id = shared.manga_id
        AND own.sources && ARRAY['mangadex', 'wikipedia']
    )
  ),
  one_shots AS MATERIALIZED (
    SELECT c.manga_id FROM manga_chapter_info c
    JOIN manga m ON m.mal_id = c.manga_id
    WHERE c.manga_id IN (SELECT id FROM ids) AND m.type = 'one_shot'
      AND m.status = 'finished' AND coalesce(m.chapters, 1) <= 1
    GROUP BY c.manga_id HAVING count(*) > 10
  )
  SELECT id, manga_id FROM manga_chapter_info
  WHERE manga_id IN (SELECT manga_id FROM copies)
  UNION
  SELECT id, manga_id FROM manga_chapter_info
  WHERE manga_id IN (SELECT manga_id FROM one_shots) AND number > 1
`

/** How many chapters of these works are of another one. */
export const countForeignChapters = async (
  executor: Executor,
  mangaIds: readonly number[]
): Promise<number> => {
  const found = await executor.execute(foreignChapters(mangaIds))
  return found.rowCount ?? 0
}

/** Deletes them, and the latest chapter worked out from them. */
export const removeForeignChapters = async (
  executor: Executor,
  mangaIds: readonly number[]
): Promise<void> => {
  await executor.execute(sql`
    WITH removed AS (
      DELETE FROM manga_chapter_info
      WHERE id IN (SELECT id FROM (${foreignChapters(mangaIds)}) foreign_rows)
      RETURNING manga_id
    )
    UPDATE manga_publication_info
    SET latest_chapter = NULL, latest_chapter_at = NULL, updated_at = now()
    WHERE manga_id IN (SELECT manga_id FROM removed)
  `)
}

/** The date of the latest chapter follows the one its row ended up with. */
export const syncLatestDates = async (
  executor: Executor,
  mangaIds: readonly number[]
): Promise<void> => {
  await executor.execute(sql`
    UPDATE manga_publication_info p
    SET latest_chapter_at = c.published_at, updated_at = now()
    FROM manga_chapter_info c
    WHERE p.manga_id IN (${idList(mangaIds)})
      AND c.manga_id = p.manga_id AND c.number = p.latest_chapter
      AND p.latest_chapter_at IS DISTINCT FROM c.published_at
  `)
}
