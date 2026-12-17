/**
 * ESPEJO de `anidev-v2/src/lib/db/schemas/manga-chapter-info, manga-publication-info, manga-volume-info` — anidev-v2 es el dueño del
 * DDL y el scraper solo lo refleja para escribir en la misma forma.
 *
 * No editar a mano: `bun run schema:mirror` (drift check: `bun run schema:mirror --check`).
 */

import { boolean, date, index, integer, jsonb, numeric, pgTable, serial, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'
import { manga } from './manga.js'

export const mangaChapterInfo = pgTable(
  'manga_chapter_info',
  {
    id: serial('id').primaryKey(),
    mangaId: integer('manga_id')
      .notNull()
      .references(() => manga.malId, { onDelete: 'cascade' }),
    number: numeric('number', { precision: 8, scale: 2 }).notNull(),
    volume: numeric('volume', { precision: 8, scale: 2 }),
    title: text('title'),
    titleNative: text('title_native'),
    publishedAt: date('published_at'),
    publishedOfficial: boolean('published_official').notNull().default(false),
    publishedBy: text('published_by'),
    pageCount: integer('page_count'),
    sources: text('sources').array().notNull().default([]),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('manga_chapter_info_manga_number_unique').on(
      t.mangaId,
      t.number
    ),
    index('manga_chapter_info_published_idx').on(t.publishedAt),
  ]
)

export interface MangaPublisherEntry {
  name: string
  type: string
}
export const mangaPublicationInfo = pgTable('manga_publication_info', {
  mangaId: integer('manga_id')
    .notNull()
    .primaryKey()
    .references(() => manga.malId, { onDelete: 'cascade' }),
  latestChapter: numeric('latest_chapter', { precision: 8, scale: 2 }),
  latestChapterAt: date('latest_chapter_at'),
  finalVolume: integer('final_volume'),
  totalChapters: integer('total_chapters'),
  licensed: boolean('licensed'),
  scanlationCompleted: boolean('scanlation_completed'),
  animeStart: text('anime_start'),
  animeEnd: text('anime_end'),
  publishers: jsonb('publishers')
    .$type<MangaPublisherEntry[]>()
    .notNull()
    .default([]),
  magazines: text('magazines').array().notNull().default([]),
  sources: text('sources').array().notNull().default([]),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
})

export const mangaVolumeInfo = pgTable(
  'manga_volume_info',
  {
    id: serial('id').primaryKey(),
    mangaId: integer('manga_id')
      .notNull()
      .references(() => manga.malId, { onDelete: 'cascade' }),
    volume: numeric('volume', { precision: 8, scale: 2 }).notNull(),
    coverUrl: text('cover_url'),
    coverLocale: text('cover_locale'),
    sources: text('sources').array().notNull().default([]),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('manga_volume_info_manga_volume_unique').on(
      t.mangaId,
      t.volume
    ),
  ]
)
