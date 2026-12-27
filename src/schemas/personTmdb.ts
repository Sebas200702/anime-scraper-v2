/**
 * ESPEJO de `anidev-v2/src/lib/db/schemas/person-tmdb` — anidev-v2 es el dueño del
 * DDL y el scraper solo lo refleja para escribir en la misma forma.
 *
 * No editar a mano: `bun run schema:mirror` (drift check: `bun run schema:mirror --check`).
 */

import { index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import { staff } from './staff.js'

export const personTmdb = pgTable(
  'person_tmdb',
  {
    staffId: integer('staff_id')
      .primaryKey()
      .references(() => staff.malId, { onDelete: 'cascade' }),
    tmdbId: integer('tmdb_id'),
    imdbId: text('imdb_id'),
    birthday: text('birthday'),
    deathday: text('deathday'),
    birthplace: text('birthplace'),
    gender: text('gender'),
    aliases: text('aliases').array(),
    homepage: text('homepage'),
    biography: text('biography'),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('person_tmdb_fetched_at_idx').on(t.fetchedAt)]
)
