/**
 * ESPEJO de `anidev-v2/src/lib/db/schemas/artist-external` — anidev-v2 es el dueño del
 * DDL y el scraper solo lo refleja para escribir en la misma forma.
 *
 * No editar a mano: `bun run schema:mirror` (drift check: `bun run schema:mirror --check`).
 */

import { integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import { artist } from './artist.js'

export const artistExternalIds = pgTable('artist_external_ids', {
  artistId: integer('artist_id')
    .primaryKey()
    .references(() => artist.id, { onDelete: 'cascade' }),
  animethemesId: integer('animethemes_id'),
  animethemesSlug: text('animethemes_slug'),
  malPersonId: integer('mal_person_id'),
  anilistId: integer('anilist_id'),
  anidbId: integer('anidb_id'),
  annId: integer('ann_id'),
  spotifyId: text('spotify_id'),
  musicbrainzId: text('musicbrainz_id'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})
