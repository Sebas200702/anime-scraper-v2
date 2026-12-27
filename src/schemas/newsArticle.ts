/**
 * ESPEJO de `anidev-v2/src/lib/db/schemas/news-article` — anidev-v2 es el dueño del
 * DDL y el scraper solo lo refleja para escribir en la misma forma.
 *
 * No editar a mano: `bun run schema:mirror` (drift check: `bun run schema:mirror --check`).
 */

import { sql } from 'drizzle-orm'
import { check, index, integer, jsonb, pgTable, serial, text, timestamp, unique } from 'drizzle-orm/pg-core'
import { newsStory } from './newsStory.js'

export const newsArticle = pgTable(
  'news_article',
  {
    id: serial('id').primaryKey(),
    // Restrict: a story cannot be removed from under its article.
    storyId: integer('story_id')
      .notNull()
      .references(() => newsStory.id, { onDelete: 'restrict' }),
    status: text('status', { enum: ['draft', 'published', 'discarded'] })
      .notNull()
      .default('draft'),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    standfirst: text('standfirst').notNull(),
    body: jsonb('body').notNull(),
    language: text('language').notNull().default('en'),
    composedBy: text('composed_by', {
      enum: ['model', 'template', 'person'],
    }).notNull(),
    modelName: text('model_name'),
    checkFlags: jsonb('check_flags').notNull().default([]),
    doubts: jsonb('doubts').notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    approvedVia: text('approved_via', { enum: ['person', 'system'] }),
    // Set null: deleting an account keeps the article and `approved_at`.
    approvedBy: text('approved_by'),
  },
  (t) => [
    unique('news_article_story_language_unique').on(t.storyId, t.language),
    index('news_article_published_idx')
      .on(t.publishedAt.desc(), t.id.desc())
      .where(sql`${t.status} = 'published'`),
    check(
      'news_article_status_check',
      sql`${t.status} IN ('draft', 'published', 'discarded')`
    ),
    check(
      'news_article_composed_by_check',
      sql`${t.composedBy} IN ('model', 'template', 'person')`
    ),
    check(
      'news_article_model_name_check',
      sql`${t.composedBy} <> 'model' OR ${t.modelName} IS NOT NULL`
    ),
    check(
      'news_article_slug_check',
      sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`
    ),
    check('news_article_body_check', sql`jsonb_typeof(${t.body}) = 'array'`),
    check(
      'news_article_check_flags_check',
      sql`jsonb_typeof(${t.checkFlags}) = 'array'`
    ),
    check(
      'news_article_doubts_check',
      sql`jsonb_typeof(${t.doubts}) = 'array'`
    ),
    check(
      'news_article_approved_via_check',
      sql`${t.approvedVia} IN ('person', 'system')`
    ),
    check(
      'news_article_published_check',
      sql`${t.status} <> 'published'
        OR (${t.publishedAt} IS NOT NULL AND ${t.approvedAt} IS NOT NULL AND ${t.approvedVia} IS NOT NULL)`
    ),
  ]
)
