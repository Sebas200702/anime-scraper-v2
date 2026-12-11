import { sql } from 'drizzle-orm'
import { db } from '../libs/db.js'
import type { MalCharacterBio } from '../processors/malCharacterBios.js'
import { chunk } from '../utils/chunk.js'

/** Solo rellena huecos: un `about` no vacío nunca se pisa. */
export const malCharacterBiosRepository = {
  async saveMalCharacterBios(results: MalCharacterBio[]): Promise<number> {
    for (const batch of chunk(results, 500)) {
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
