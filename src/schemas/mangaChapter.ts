/**
 * ESPEJO de `anidev-v2/src/lib/db/schemas/manga-chapter` — anidev-v2 es el dueño del
 * DDL y el scraper solo lo refleja para escribir en la misma forma.
 *
 * No editar a mano: `bun run schema:mirror` (drift check: `bun run schema:mirror --check`).
 */

import { integer, numeric, pgTable, serial, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'
import { manga } from './manga.js'

export const mangaChapter = pgTable(
  'manga_chapter',
  {
    id: serial('id').primaryKey(),
    mangaId: integer('manga_id')
      .notNull()
      .references(() => manga.malId, { onDelete: 'cascade' }),
    language: text('language').notNull(),
    number: numeric('number', { precision: 8, scale: 2 }).notNull(),
    title: text('title'),
  },
  (t) => [
    uniqueIndex('manga_chapter_manga_language_number_unique').on(
      t.mangaId,
      t.language,
      t.number
    ),
  ]
)
export const mangaChapterSource = pgTable(
  'manga_chapter_source',
  {
    id: serial('id').primaryKey(),
    chapterId: integer('chapter_id')
      .notNull()
      .references(() => mangaChapter.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    ref: text('ref').notNull(),
    pageCount: integer('page_count'),
    groupName: text('group_name'),
    priority: integer('priority').notNull().default(100),
    scrapedAt: timestamp('scraped_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('manga_chapter_source_chapter_provider_unique').on(
      t.chapterId,
      t.provider
    ),
  ]
)
