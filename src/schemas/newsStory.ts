/**
 * ESPEJO de `anidev-v2/src/lib/db/schemas/news-story` — anidev-v2 es el dueño del
 * DDL y el scraper solo lo refleja para escribir en la misma forma.
 *
 * No editar a mano: `bun run schema:mirror` (drift check: `bun run schema:mirror --check`).
 */

import { sql } from 'drizzle-orm'
import { boolean, check, index, integer, pgTable, primaryKey, real, serial, text, timestamp } from 'drizzle-orm/pg-core'

export const NEWS_STORY_TYPES = [
  'announcement',
  'date',
  'trailer',
  'cast',
  'music',
  'interview',
  'obituary',
  'industry',
  'other',
] as const
export const NEWS_ENTITY_TYPES = [
  'anime',
  'manga',
  'character',
  'staff',
  'producer',
  'magazine',
  'music',
] as const
export const newsStory = pgTable(
  'news_story',
  {
    id: serial('id').primaryKey(),
    type: text('type', { enum: NEWS_STORY_TYPES }).notNull().default('other'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      'news_story_type_check',
      sql`${t.type} IN ('announcement', 'date', 'trailer', 'cast', 'music',
        'interview', 'obituary', 'industry', 'other')`
    ),
  ]
)
export const newsStoryEntity = pgTable(
  'news_story_entity',
  {
    // A link means nothing without its story.
    storyId: integer('story_id')
      .notNull()
      .references(() => newsStory.id, { onDelete: 'cascade' }),
    entityType: text('entity_type', { enum: NEWS_ENTITY_TYPES }).notNull(),
    entityId: integer('entity_id').notNull(),
    confidence: real('confidence').notNull(),
    isMain: boolean('is_main').notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.storyId, t.entityType, t.entityId] }),
    index('news_story_entity_target_idx').on(t.entityType, t.entityId),
    check(
      'news_story_entity_type_check',
      sql`${t.entityType} IN ('anime', 'manga', 'character', 'staff',
        'producer', 'magazine', 'music')`
    ),
    check(
      'news_story_entity_confidence_check',
      sql`${t.confidence} BETWEEN 0 AND 1`
    ),
  ]
)
