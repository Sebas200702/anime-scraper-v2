/**
 * ESPEJO de `anidev-v2/src/lib/db/schemas/magazine` — anidev-v2 es el dueño del
 * DDL y el scraper solo lo refleja para escribir en la misma forma.
 *
 * No editar a mano: `bun run schema:mirror` (drift check: `bun run schema:mirror --check`).
 */

import { integer, pgTable, text } from 'drizzle-orm/pg-core'
import { searchFoldIndex } from './search-fold-index.js'

export const magazine = pgTable(
  'magazine',
  {
    malId: integer('mal_id').primaryKey(),
    name: text('name').notNull(),
    nameNative: text('name_native'),
    publisher: text('publisher'),
    demographic: text('demographic'),
    established: text('established'),
    about: text('about'),
    website: text('website'),
    country: text('country'),
  },
  (t) => [searchFoldIndex('magazine_name_fold_trgm_idx', t.name)]
)
