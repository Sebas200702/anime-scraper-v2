import { sql } from 'drizzle-orm'
import { closeDb, db } from '../libs/db.js'
import { MANGA_METADATA_SOURCE } from '../shared/mangaMetadataTasks.js'

/**
 * One-off after a bulk backfill: it completes every manga on the same day, so
 * the ~74k finished ones would all fall due together 180 days later. Spreads
 * those still more than 150 days away over days 4-180. The 3-day tasks need no
 * spreading: the run budget already staggers them.
 *
 *   bun run mangaMetadata:spread-refresh
 */
try {
  const result = await db.execute(sql`
    UPDATE ingest.task
    SET refresh_after = now() + interval '4 days' + random() * interval '176 days',
        updated_at = now()
    WHERE source = ${MANGA_METADATA_SOURCE}
      AND status = 'completed'
      AND refresh_after > now() + interval '150 days'
  `)
  console.log(`✓ Spread the refresh of ${result.rowCount ?? 0} manga`)
} catch (error) {
  console.error('Fatal spreadMangaMetadataRefresh:', error)
  process.exitCode = 1
} finally {
  await closeDb()
}
