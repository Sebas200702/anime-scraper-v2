import { sql } from 'drizzle-orm'
import { closeDb, db } from '../libs/db.js'
import {
  findCorrections,
  saveCorrections,
} from '../repositories/mangaCorrections.js'
import {
  countForeignChapters,
  removeForeignChapters,
  syncLatestDates,
} from '../repositories/mangaForeignChapters.js'
import {
  findVolumeChanges,
  saveVolumeChanges,
} from '../repositories/mangaVolumes.js'
import { MANGA_METADATA_SOURCE } from '../shared/mangaMetadataTasks.js'
import { chunk } from '../utils/chunk.js'

/**
 * Settles the volume of the chapters already stored: removes the volumes out
 * of order and fills the ones the others prove (marked `volume-inferred` in
 * `sources`), and takes out false dates and titles. Makes no requests, and a second run changes nothing. With
 * `--requeue` it also queues again the works that may have lost volumes to one
 * wrong label, and those with a false date, which only their sources can give
 * back: pass it once.
 *
 *   bun run mangaMetadata:backfill-volumes            # only counts
 *   bun run mangaMetadata:backfill-volumes --apply [--requeue]
 */
const WORKS_PER_BATCH = 1_000
const apply = process.argv.includes('--apply')
const requeue = apply && process.argv.includes('--requeue')

/**
 * Works whose volumes rise by more than the chapters passed: every volume has
 * at least one chapter, so the label is wrong and the old merge dropped the
 * lower volumes after it.
 */
const suspects = sql`
  SELECT DISTINCT manga_id FROM (
    SELECT manga_id, number, volume,
      lag(volume, 1, 0) OVER w AS volume_before,
      lag(number, 1, 0) OVER w AS number_before
    FROM manga_chapter_info
    WHERE volume IS NOT NULL AND NOT ('volume-inferred' = ANY(sources))
    WINDOW w AS (PARTITION BY manga_id ORDER BY number)
  ) steps
  WHERE volume - volume_before > ceil(number - number_before) + 1
`

try {
  // Before the placement: it removes the wrong labels this looks for.
  const queued = requeue
    ? await db.execute(sql`
        UPDATE ingest.task
        SET status = 'pending', attempts = 0, last_error = NULL,
            scheduled_at = now(), updated_at = now()
        WHERE source = ${MANGA_METADATA_SOURCE}
          AND status NOT IN ('pending', 'in_progress')
          AND (payload->>'mangaId')::int IN (${suspects})
      `)
    : await db.execute(suspects)

  const datesToRead = new Set<number>()
  const works = await db.execute<{ manga_id: number }>(sql`
    SELECT DISTINCT manga_id FROM manga_chapter_info ORDER BY manga_id
  `)
  const count = {
    foreign: 0,
    dates: 0,
    titles: 0,
    filled: 0,
    removed: 0,
    moved: 0,
    marked: 0,
    works: 0,
  }
  const ids = works.rows.map((row) => row.manga_id)
  for (const batch of chunk(ids, WORKS_PER_BATCH)) {
    const changes = await db.transaction(async (tx) => {
      count.foreign += await countForeignChapters(tx, batch)
      if (apply) await removeForeignChapters(tx, batch)
      const found = await findVolumeChanges(tx, batch)
      const corrections = await findCorrections(tx, batch)
      if (apply) {
        await saveVolumeChanges(tx, found)
        await saveCorrections(tx, corrections)
        await syncLatestDates(tx, batch)
      }
      for (const { mangaId, hasWrongDate, hasWrongTitle } of corrections) {
        if (hasWrongDate) {
          count.dates++
          datesToRead.add(mangaId)
        }
        if (hasWrongTitle) count.titles++
      }
      return found
    })
    count.works += new Set(changes.map(({ mangaId }) => mangaId)).size
    for (const { before, volume } of changes) {
      if (before === null) count.filled++
      else if (volume === null) count.removed++
      else if (Number(before) !== Number(volume)) count.moved++
      else count.marked++
    }
  }
  console.log(
    `${apply ? '✓ Applied' : 'Dry run (--apply writes)'}: ${ids.length} works read, ${count.works} changed`
  )
  console.log(
    `  volumes: ${count.filled} filled, ${count.moved} corrected, ${count.removed} removed, ${count.marked} only marked`
  )
  console.log(`  ${count.foreign} chapters of another work`)
  console.log(`  ${count.dates} false dates, ${count.titles} titles cleaned`)
  for (const batch of requeue ? chunk([...datesToRead], 5_000) : [])
    await db.execute(sql`
      UPDATE ingest.task
      SET status = 'pending', attempts = 0, last_error = NULL,
          scheduled_at = now(), updated_at = now()
      WHERE source = ${MANGA_METADATA_SOURCE}
        AND status NOT IN ('pending', 'in_progress')
        AND (payload->>'mangaId')::int = ANY(
          SELECT jsonb_array_elements_text(${JSON.stringify(batch)}::jsonb)::int
        )
    `)
  console.log(
    `  ${datesToRead.size} works ${requeue ? 'queued' : 'to queue (--requeue)'} to read their dates again`
  )
  console.log(
    `  ${queued.rowCount ?? 0} works ${requeue ? 'queued' : 'to queue (--requeue)'} to read their volumes again`
  )
} catch (error) {
  console.error('Fatal backfillMangaVolumes:', error)
  process.exitCode = 1
} finally {
  await closeDb()
}
