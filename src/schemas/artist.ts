/**
 * ESPEJO de `anidev-v2/src/lib/db/schemas/artist` — anidev-v2 es el dueño del
 * DDL y el scraper solo lo refleja para escribir en la misma forma.
 *
 * No editar a mano: `bun run schema:mirror` (drift check: `bun run schema:mirror --check`).
 */

import { sql } from 'drizzle-orm'
import { check, date, index, integer, pgTable, serial, text, type AnyPgColumn, uniqueIndex } from 'drizzle-orm/pg-core'
import { staff } from './staff.js'
import { searchFoldIndex } from './search-fold-index.js'

export const artist = pgTable(
  'artist',
  {
    id: serial('id').primaryKey(),
    name: text('name').notNull(),
    malId: integer('mal_id').references(() => staff.malId, {
      onDelete: 'set null',
    }),
    kind: text('kind'),
    country: text('country'),
    birthday: text('birthday'),
    formedDate: date('formed_date'),
    formedPrecision: text('formed_precision'),
    nameNative: text('name_native'),
    deathDate: text('death_date'),
    activeFrom: integer('active_from'),
    activeTo: integer('active_to'),
    mergedInto: integer('merged_into').references(
      (): AnyPgColumn => artist.id,
      { onDelete: 'set null' }
    ),
  },
  (t) => [
    uniqueIndex('artist_name_unique').on(t.name),
    index('artist_mal_id_idx').on(t.malId),
    searchFoldIndex('artist_name_fold_trgm_idx', t.name),
    index('artist_merged_into_idx')
      .on(t.mergedInto)
      .where(sql`${t.mergedInto} IS NOT NULL`),
    // Search by the names of merged rows: a few hundred rows, kept apart.
    searchFoldIndex('artist_merged_name_fold_idx', t.name).where(
      sql`${t.mergedInto} IS NOT NULL`
    ),
    searchFoldIndex('artist_merged_native_fold_idx', t.nameNative).where(
      sql`${t.mergedInto} IS NOT NULL`
    ),
    check('artist_merged_into_differs', sql`${t.mergedInto} <> ${t.id}`),
  ]
)
