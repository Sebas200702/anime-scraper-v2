/**
 * ESPEJO de `anidev-v2/src/lib/db/schemas/artist` — anidev-v2 es el dueño del
 * DDL y el scraper solo lo refleja para escribir en la misma forma.
 *
 * No editar a mano: `bun run schema:mirror` (drift check: `bun run schema:mirror --check`).
 */

import {
  type AnyPgColumn,
  date,
  index,
  integer,
  pgTable,
  serial,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core'
import { staff } from './staff.js'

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
    /** Set on a duplicate row: the artist kept in its place. */
    mergedInto: integer('merged_into').references(
      (): AnyPgColumn => artist.id,
      { onDelete: 'set null' }
    ),
  },
  (t) => [
    uniqueIndex('artist_name_unique').on(t.name),
    index('artist_mal_id_idx').on(t.malId),
    // Backs the artist name search (`ILIKE '%q%'`).
    index('artist_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
  ]
)
