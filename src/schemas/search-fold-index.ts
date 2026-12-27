/**
 * ESPEJO de `anidev-v2/src/lib/db/schemas/search-fold-index` — anidev-v2 es el dueño del
 * DDL y el scraper solo lo refleja para escribir en la misma forma.
 *
 * No editar a mano: `bun run schema:mirror` (drift check: `bun run schema:mirror --check`).
 */

import { sql } from 'drizzle-orm'
import { index, type AnyPgColumn } from 'drizzle-orm/pg-core'

export const searchFoldIndex = (name: string, column: AnyPgColumn) =>
  index(name).using('gin', sql`search_fold(${column}) gin_trgm_ops`)
export const compactSearchFoldIndex = (name: string, column: AnyPgColumn) =>
  index(name).using(
    'gin',
    sql`replace(search_fold(${column}), ' ', '') gin_trgm_ops`
  )
