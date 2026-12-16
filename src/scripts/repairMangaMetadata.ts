import { sql } from 'drizzle-orm'
import { closeDb, db } from '../libs/db.js'
import { MANGA_METADATA_SOURCE } from '../shared/mangaMetadataTasks.js'

/**
 * One-off after the fix for false chapters. Clears the placeholder dates
 * already stored (an upsert keeps the old date when the new run has none) and
 * queues again every manga with stored chapters: the new run deletes the
 * chapters it proves false and fills the missing titles.
 *
 *   bun run mangaMetadata:repair
 */
try {
  const dates = await db.execute(sql`
    UPDATE manga_chapter_info
    SET published_at = NULL, published_official = false, published_by = NULL,
        updated_at = now()
    WHERE published_at < '1900-01-01'
  `)
  const tasks = await db.execute(sql`
    UPDATE ingest.task
    SET status = 'pending', attempts = 0, last_error = NULL,
        scheduled_at = now(), updated_at = now()
    WHERE source = ${MANGA_METADATA_SOURCE}
      AND status NOT IN ('pending', 'in_progress')
      AND (payload->>'mangaId')::int IN (SELECT manga_id FROM manga_chapter_info)
  `)
  console.log(
    `✓ Cleared ${dates.rowCount ?? 0} placeholder dates, queued ${tasks.rowCount ?? 0} manga`
  )
} catch (error) {
  console.error('Fatal repairMangaMetadata:', error)
  process.exitCode = 1
} finally {
  await closeDb()
}
