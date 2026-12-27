import { sql } from 'drizzle-orm'
import { db } from '../libs/db.js'
import type { MalPersonProcessorResult } from '../processors/malPerson.js'
import { isRealImageUrl } from '../shared/imagePlaceholders.js'
import { chunk } from '../utils/chunk.js'
import { unique } from '../utils/deduplicate.js'

/**
 * Guarda la ficha de las personas de MAL (staff).
 *
 * La ficha de la API v2 es la fuente de verdad del **nombre** (el HTML de la
 * ficha de anime solo mostraba los primeros 10 personajes) y del **retrato**:
 * la API devuelve la miniatura y aquí se guarda la versión grande (la misma
 * ruta sin la "t" del thumbnail).
 */
export const malPersonRepository = {
  async saveMalPerson(results: MalPersonProcessorResult[]): Promise<number> {
    const staffRows = results.filter((r) => r.kind === 'staff')

    // Only staff: a person id is never a character id.
    if (staffRows.length > 0) {
      for (const batch of chunk(staffRows, 500)) {
        await db.execute(sql`
          INSERT INTO staff (mal_id, name, given_name, family_name, birthday, about)
          SELECT v.id, v.name, v.given_name, v.family_name, v.birthday, v.about
          FROM (VALUES ${sql.join(
            batch.map(
              (r) =>
                sql`(${r.id}::int, ${r.name}::text, ${r.givenName}::text, ${r.familyName}::text, ${r.birthday}::text, ${r.about}::text)`
            ),
            sql`, `
          )}) AS v(id, name, given_name, family_name, birthday, about)
          ON CONFLICT (mal_id) DO UPDATE SET
            name = COALESCE(NULLIF(EXCLUDED.name, ''), staff.name),
            given_name = COALESCE(EXCLUDED.given_name, staff.given_name),
            family_name = COALESCE(EXCLUDED.family_name, staff.family_name),
            birthday = COALESCE(EXCLUDED.birthday, staff.birthday),
            about = COALESCE(EXCLUDED.about, staff.about)
        `)
      }

      const aliases = unique(
        staffRows.flatMap((r) =>
          r.alternativeNames.map((name) => ({ staffId: r.id, name }))
        ),
        (a) => `${a.staffId}:${a.name}`
      )
      for (const batch of chunk(aliases, 1_000)) {
        await db.execute(sql`
          INSERT INTO staff_alternative_name (staff_id, name)
          SELECT v.staff_id, v.name
          FROM (VALUES ${sql.join(
            batch.map((a) => sql`(${a.staffId}::int, ${a.name}::text)`),
            sql`, `
          )}) AS v(staff_id, name)
          ON CONFLICT DO NOTHING
        `)
      }

      const portraits = staffRows.filter((r) => isRealImageUrl(r.imageUrl))
      for (const batch of chunk(portraits, 500)) {
        await db.execute(sql`
          INSERT INTO staff_media (staff_id, media_type, src, size, source, priority)
          SELECT v.id, 'poster', v.image_url, NULL, 'mal', 20
          FROM (VALUES ${sql.join(
            batch.map((r) => sql`(${r.id}::int, ${r.imageUrl}::text)`),
            sql`, `
          )}) AS v(id, image_url)
          ON CONFLICT (staff_id, media_type, src) DO NOTHING
        `)
      }
    }

    return results.length
  },
}
