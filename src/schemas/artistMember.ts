/**
 * ESPEJO de `anidev-v2/src/lib/db/schemas/artist-member` — anidev-v2 es el dueño del
 * DDL y el scraper solo lo refleja para escribir en la misma forma.
 *
 * No editar a mano: `bun run schema:mirror` (drift check: `bun run schema:mirror --check`).
 */

import { sql } from 'drizzle-orm'
import {
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
} from 'drizzle-orm/pg-core'
import { artist } from './artist.js'

export const artistMember = pgTable(
  'artist_member',
  {
    groupId: integer('group_id')
      .notNull()
      .references(() => artist.id, { onDelete: 'cascade' }),
    memberId: integer('member_id')
      .notNull()
      .references(() => artist.id, { onDelete: 'cascade' }),
    source: text('source').notNull(),
  },
  (t) => [
    primaryKey({
      name: 'artist_member_pk',
      columns: [t.groupId, t.memberId],
    }),
    index('artist_member_member_id_idx').on(t.memberId),
    check('artist_member_distinct_check', sql`${t.groupId} <> ${t.memberId}`),
  ]
)
