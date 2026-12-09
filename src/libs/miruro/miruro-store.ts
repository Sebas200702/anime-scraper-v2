import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { miruroTitle } from '../../schemas/miruro.js'
import type { MiruroTitle } from '../../schemas/miruro.js'
import type { MiruroTitleInsert } from './miruro-types.js'

/**
 * Upsert idempotente de la fila de identidad de `miruro_title` por `token`
 * (S2). En conflicto se actualizan únicamente los datos de captura —
 * conteos, `domain` y `fetchedAt` — porque token/slug/ids definen la
 * identidad y no deben pisarse entre ingestas. `fetchedAt` ausente cae a
 * `new Date()`.
 *
 * Recibe el motor por parámetro (inyección) para que los tests corran contra
 * una DB desechable; el script de siembra pasa el pool del scraper.
 */
export const upsertMiruroTitle = async <
  TSchema extends Record<string, unknown> = Record<string, never>,
>(
  database: NodePgDatabase<TSchema>,
  row: MiruroTitleInsert
): Promise<MiruroTitle> => {
  const [stored] = await database
    .insert(miruroTitle)
    .values(row)
    .onConflictDoUpdate({
      target: miruroTitle.token,
      set: {
        subCount: row.subCount,
        dubCount: row.dubCount,
        domain: row.domain,
        fetchedAt: row.fetchedAt ?? new Date(),
      },
    })
    .returning()
  if (stored === undefined) {
    throw new Error('upsert de miruro_title no devolvió fila')
  }
  return stored
}
