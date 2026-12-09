import { sql } from 'drizzle-orm'
import { db } from '../libs/db.js'
import type { MalCharacterPageResult } from '../processors/malCharacterPage.js'
import { chunk } from '../utils/chunk.js'

/** ¿El personaje ya tiene `about` no vacío? */
export const hasCharacterAbout = async (characterId: number) => {
  const { rows } = await db.execute(
    sql`SELECT 1 FROM character WHERE mal_id = ${characterId} AND about IS NOT NULL AND about <> '' LIMIT 1`
  )
  return rows.length > 0
}

/**
 * Guarda la biografía de los personajes. Solo rellena huecos: un `about`
 * existente (no vacío) nunca se pisa y un `null` jamás escribe.
 */
export const malCharacterPageRepository = {
  async saveMalCharacterPage(
    results: MalCharacterPageResult[]
  ): Promise<number> {
    const withAbout = results.filter(
      (r): r is MalCharacterPageResult & { about: string } => Boolean(r.about)
    )
    for (const batch of chunk(withAbout, 500)) {
      await db.execute(sql`
        UPDATE character c
        SET about = v.about
        FROM (VALUES ${sql.join(
          batch.map((r) => sql`(${r.characterId}::int, ${r.about}::text)`),
          sql`, `
        )}) AS v(mal_id, about)
        WHERE c.mal_id = v.mal_id AND (c.about IS NULL OR c.about = '')
      `)
    }
    return results.length
  },
}
