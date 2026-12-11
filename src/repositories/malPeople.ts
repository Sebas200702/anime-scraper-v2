import { sql } from 'drizzle-orm'
import { db } from '../libs/db.js'
import type { MalPeopleProcessorResult } from '../types/index.js'
import { chunk } from '../utils/chunk.js'
import { unique } from '../utils/deduplicate.js'
import { mediaRepository } from './media.js'

/**
 * Guarda los retratos (`og:image`) y la biografía de personas (staff) de su
 * ficha de MAL. Idempotente: el retrato tiene identidad `(staff_id, media_type,
 * src)` y la biografía solo rellena huecos (nunca pisa un `about` no vacío).
 */
export const malPeopleRepository = {
  async saveMalPeople(results: MalPeopleProcessorResult[]): Promise<number> {
    const media = results
      .flatMap((r) => r.staffMedia)
      .map((m) => ({
        entityType: 'staff' as const,
        entityId: m.entityId,
        mediaType: m.mediaType,
        src: m.src,
        size: null,
      }))
    const items = unique(media, (m) => `${m.entityId}:${m.mediaType}:${m.src}`)

    const about = results.flatMap((r) => r.staffAbout ?? [])
    for (const batch of chunk(about, 500)) {
      await db.execute(sql`
        UPDATE staff s
        SET about = v.about
        FROM (VALUES ${sql.join(
          batch.map((a) => sql`(${a.staffId}::int, ${a.about}::text)`),
          sql`, `
        )}) AS v(mal_id, about)
        WHERE s.mal_id = v.mal_id AND (s.about IS NULL OR s.about = '')
      `)
    }

    return await mediaRepository.saveMedia(items, 'mal')
  },
}
