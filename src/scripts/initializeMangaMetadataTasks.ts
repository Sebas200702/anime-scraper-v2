import { sql } from 'drizzle-orm'
import { db } from '../libs/db.js'
import { taskRepository } from '../repositories/tasks.js'
import {
  MANGA_METADATA_SOURCE,
  mangaMetadataTaskRows,
} from '../shared/mangaMetadataTasks.js'

/**
 * Siembra una tarea por manga para su catálogo de metadatos de capítulos y de
 * publicación (MangaBaka + MangaUpdates + MangaDex). Idempotente: solo crea lo
 * que falta. El orden (miembros de MAL) da la prioridad: los más leídos
 * primero.
 *
 * Backfill (ver docs/MANGA-CHAPTER-METADATA.md):
 *   bun run mangaMetadata:seed-tasks
 *   bun src/scripts/incremental.ts --drain --sources=mangaMetadata --budget=100000 --deadline=172800
 */
export const initializeMangaMetadataTasks = async () => {
  const existing = await taskRepository.getExistingEntityIds(
    MANGA_METADATA_SOURCE
  )
  console.log(
    `Found ${existing.size} existing ${MANGA_METADATA_SOURCE} tasks — skipping those`
  )

  const rows = (
    await db.execute(
      sql`SELECT mal_id FROM manga ORDER BY members DESC NULLS LAST, mal_id`
    )
  ).rows as unknown as { mal_id: number }[]

  const tasks = mangaMetadataTaskRows(
    rows.map((row) => row.mal_id),
    existing
  )
  for (let i = 0; i < tasks.length; i += 5000)
    await taskRepository.createManyTasks(tasks.slice(i, i + 5000))
  console.log(`✓ Created ${tasks.length} manga metadata tasks`)
}

if (import.meta.main) {
  const { closeDb } = await import('../libs/db.js')
  try {
    await initializeMangaMetadataTasks()
  } catch (error) {
    console.error('Fatal initializeMangaMetadataTasks:', error)
    process.exitCode = 1
  } finally {
    await closeDb()
  }
}
