/**
 * Borra de `*_media` las filas cuya `src` es un placeholder de proveedor
 * (interrogante de MAL, logo del sitio, `default.jpg` de AniList…).
 *
 * Las reglas salen de `src/shared/imagePlaceholders.ts` (mismos patrones que
 * usa TS al escribir), así que el borrado y el bloqueo nunca divergen.
 * Idempotente: una segunda pasada no encuentra nada.
 *
 * Uso: bun run media:cleanup-placeholders [--dry]
 *   --dry  solo cuenta por tabla; no borra nada.
 */
import { sql } from 'drizzle-orm'
import { db } from '../libs/db.js'
import { PLACEHOLDER_URL_PATTERNS } from '../shared/imagePlaceholders.js'

export const MEDIA_TABLES = [
  'anime_media',
  'episode_media',
  'character_media',
  'manga_media',
  'producer_media',
  'music_media',
  'staff_media',
] as const

/** Condición SQL sobre `src`: coincide con alguna regla de placeholder. */
export const placeholderPredicate = () =>
  sql`src ~* ANY (ARRAY[${sql.join(
    PLACEHOLDER_URL_PATTERNS.map((p) => sql`${p}::text`),
    sql`, `
  )}])`

type Executor = Pick<typeof db, 'execute'>

const countIn = async (exec: Executor, table: string): Promise<number> => {
  const res = await exec.execute(
    sql`SELECT count(*)::int AS n FROM ${sql.raw(table)} WHERE ${placeholderPredicate()}`
  )
  return Number((res.rows[0] as { n: number } | undefined)?.n ?? 0)
}

/** Cuenta (y borra salvo `dry`) los placeholders de cada tabla. */
export const cleanupPlaceholderMedia = async (
  dry: boolean
): Promise<Record<string, number>> => {
  const counts: Record<string, number> = {}
  for (const table of MEDIA_TABLES) {
    if (dry) {
      counts[table] = await countIn(db, table)
      continue
    }
    counts[table] = await db.transaction(async (tx) => {
      const res = await tx.execute(
        sql`DELETE FROM ${sql.raw(table)} WHERE ${placeholderPredicate()}`
      )
      return res.rowCount ?? 0
    })
  }
  return counts
}

const main = async () => {
  const dry = process.argv.includes('--dry')
  const counts = await cleanupPlaceholderMedia(dry)
  console.log(dry ? 'DRY RUN (nada se borra):' : 'Borrado:')
  for (const [table, n] of Object.entries(counts)) {
    console.log(`  ${table}: ${n}`)
  }
  process.exit(0)
}

if (import.meta.main) await main()
