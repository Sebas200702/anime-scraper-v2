/**
 * ESPEJO de `anidev-v2/src/lib/db/schemas/entity-external-link` — anidev-v2 es el dueño del
 * DDL y el scraper solo lo refleja para escribir en la misma forma.
 *
 * No editar a mano: `bun run schema:mirror` (drift check: `bun run schema:mirror --check`).
 */

import {
  integer,
  pgTable,
  serial,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core'
import { artist } from './artist.js'
import { magazine } from './magazine.js'
import { producer } from './producer.js'
import { staff } from './staff.js'

const linkColumns = () => ({
  site: text('site').notNull(),
  url: text('url').notNull(),
  type: text('type'),
  icon: text('icon'),
  source: text('source'),
})
export const artistExternalLink = pgTable(
  'artist_external_link',
  {
    id: serial('id').primaryKey(),
    artistId: integer('artist_id')
      .notNull()
      .references(() => artist.id, { onDelete: 'cascade' }),
    ...linkColumns(),
  },
  (t) => [
    uniqueIndex('artist_external_link_artist_id_url_unique').on(
      t.artistId,
      t.url
    ),
  ]
)
export const staffExternalLink = pgTable(
  'staff_external_link',
  {
    id: serial('id').primaryKey(),
    staffId: integer('staff_id')
      .notNull()
      .references(() => staff.malId, { onDelete: 'cascade' }),
    ...linkColumns(),
  },
  (t) => [
    uniqueIndex('staff_external_link_staff_id_url_unique').on(t.staffId, t.url),
  ]
)
export const producerExternalLink = pgTable(
  'producer_external_link',
  {
    id: serial('id').primaryKey(),
    producerId: integer('producer_id')
      .notNull()
      .references(() => producer.malId, { onDelete: 'cascade' }),
    ...linkColumns(),
  },
  (t) => [
    uniqueIndex('producer_external_link_producer_id_url_unique').on(
      t.producerId,
      t.url
    ),
  ]
)
export const magazineExternalLink = pgTable(
  'magazine_external_link',
  {
    id: serial('id').primaryKey(),
    magazineId: integer('magazine_id')
      .notNull()
      .references(() => magazine.malId, { onDelete: 'cascade' }),
    ...linkColumns(),
  },
  (t) => [
    uniqueIndex('magazine_external_link_magazine_id_url_unique').on(
      t.magazineId,
      t.url
    ),
  ]
)
