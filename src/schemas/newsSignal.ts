/**
 * ESPEJO de `anidev-v2/src/lib/db/schemas/news-signal` — anidev-v2 es el dueño del
 * DDL y el scraper solo lo refleja para escribir en la misma forma.
 *
 * No editar a mano: `bun run schema:mirror` (drift check: `bun run schema:mirror --check`).
 */

import { sql } from 'drizzle-orm'
import { check, index, integer, jsonb, pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core'
import { newsStory } from './newsStory.js'

export const newsSignal = pgTable(
  'news_signal',
  {
    id: serial('id').primaryKey(),
    sourceId: text('source_id').notNull(),
    sourceName: text('source_name').notNull(),
    url: text('url').notNull().unique(),
    title: text('title').notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    facts: jsonb('facts').notNull().default({}),
    // Null until grouped. The row survives its story, so the URL stays known.
    storyId: integer('story_id').references(() => newsStory.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('news_signal_story_idx').on(t.storyId),
    check('news_signal_url_check', sql`${t.url} ~ '^https?://'`),
    check('news_signal_title_check', sql`length(${t.title}) <= 500`),
    check(
      'news_signal_facts_check',
      sql`jsonb_typeof(${t.facts}) = 'object'
        AND octet_length(${t.facts}::text) <= 8192`
    ),
  ]
)
