/**
 * ESPEJO de `anidev-v2/src/lib/db/schemas/manga-relations, manga-credit-relations` — anidev-v2 es el dueño del
 * DDL y el scraper solo lo refleja para escribir en la misma forma.
 *
 * No editar a mano: `bun run schema:mirror` (drift check: `bun run schema:mirror --check`).
 */

import { check, index, integer, pgTable, primaryKey, text } from 'drizzle-orm/pg-core'
import { demographic, genre, theme } from './animeTaxonomy.js'
import { manga } from './manga.js'
import { sql } from 'drizzle-orm'
import { character } from './character.js'
import { producer } from './producer.js'
import { staff } from './staff.js'

export const mangaGenre = pgTable(
  'manga_genre',
  {
    mangaId: integer('manga_id')
      .notNull()
      .references(() => manga.malId, { onDelete: 'cascade' }),
    genreId: integer('genre_id')
      .notNull()
      .references(() => genre.malId, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.mangaId, t.genreId] }),
    index('manga_genre_genre_id_idx').on(t.genreId),
  ]
)
export const mangaTheme = pgTable(
  'manga_theme',
  {
    mangaId: integer('manga_id')
      .notNull()
      .references(() => manga.malId, { onDelete: 'cascade' }),
    themeId: integer('theme_id')
      .notNull()
      .references(() => theme.malId, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.mangaId, t.themeId] }),
    index('manga_theme_theme_id_idx').on(t.themeId),
  ]
)
export const mangaDemographic = pgTable(
  'manga_demographic',
  {
    mangaId: integer('manga_id')
      .notNull()
      .references(() => manga.malId, { onDelete: 'cascade' }),
    demographicId: integer('demographic_id')
      .notNull()
      .references(() => demographic.malId, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.mangaId, t.demographicId] }),
    index('manga_demographic_demographic_id_idx').on(t.demographicId),
  ]
)

export const mangaStaff = pgTable(
  'manga_staff',
  {
    mangaId: integer('manga_id')
      .notNull()
      .references(() => manga.malId, { onDelete: 'cascade' }),
    staffId: integer('staff_id')
      .notNull()
      .references(() => staff.malId, { onDelete: 'cascade' }),
    role: text('role').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.mangaId, t.staffId, t.role] }),
    index('manga_staff_staff_id_idx').on(t.staffId),
  ]
)
export const mangaCharacter = pgTable(
  'manga_character',
  {
    mangaId: integer('manga_id')
      .notNull()
      .references(() => manga.malId, { onDelete: 'cascade' }),
    characterId: integer('character_id')
      .notNull()
      .references(() => character.malId, { onDelete: 'cascade' }),
    role: text('role').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.mangaId, t.characterId, t.role] }),
    index('manga_character_character_id_idx').on(t.characterId),
    check(
      'manga_character_role_check',
      sql`${t.role} IN ('Main', 'Supporting', 'Background')`
    ),
  ]
)
export const mangaProducer = pgTable(
  'manga_producer',
  {
    mangaId: integer('manga_id')
      .notNull()
      .references(() => manga.malId, { onDelete: 'cascade' }),
    producerId: integer('producer_id')
      .notNull()
      .references(() => producer.malId, { onDelete: 'cascade' }),
    role: text('role').notNull().default('publisher'),
  },
  (t) => [
    primaryKey({ columns: [t.mangaId, t.producerId, t.role] }),
    index('manga_producer_role_idx').on(t.role, t.producerId),
    index('manga_producer_producer_id_idx').on(t.producerId, t.role),
  ]
)
export const mangaRelation = pgTable(
  'manga_relation',
  {
    mangaId: integer('manga_id')
      .notNull()
      .references(() => manga.malId, { onDelete: 'cascade' }),
    relatedMangaId: integer('related_manga_id')
      .notNull()
      .references(() => manga.malId, { onDelete: 'cascade' }),
    relationType: text('relation_type').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.mangaId, t.relatedMangaId, t.relationType] }),
    index('manga_relation_related_manga_id_idx').on(t.relatedMangaId),
    check(
      'manga_relation_type_check',
      sql`${t.relationType} IN ('Sequel', 'Prequel', 'Side Story', 'Alternative Setting', 'Alternative Version', 'Parent Story', 'Full Story', 'Spin-off', 'Summary', 'Character', 'Adaptation', 'Other')`
    ),
    check(
      'manga_relation_no_self_check',
      sql`${t.mangaId} <> ${t.relatedMangaId}`
    ),
  ]
)
