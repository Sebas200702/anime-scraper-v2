/**
 * ESPEJO de `anidev-v2/src/lib/db/schemas/manga` — anidev-v2 es el dueño del
 * DDL y el scraper solo lo refleja para escribir en la misma forma.
 *
 * No editar a mano: `bun run schema:mirror` (drift check: `bun run schema:mirror --check`).
 */

import { sql } from 'drizzle-orm'
import { boolean, check, index, integer, pgTable, real, serial, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'

export const manga = pgTable(
  'manga',
  {
    malId: integer('mal_id').primaryKey().notNull(),
    type: text('type').notNull().default('manga'),
    title: text('title').notNull(),
    titleEnglish: text('title_english'),
    titleJapanese: text('title_japanese'),
    status: text('status'),
    chapters: integer('chapters'),
    volumes: integer('volumes'),
    score: real('score'),
    scoredBy: integer('scored_by'),
    popularityRank: integer('popularity_rank'),
    ranking: integer('ranking'),
    members: integer('members'),
    favorites: integer('favorites'),
    year: integer('year'),
    synopsis: text('synopsis'),
    background: text('background'),
    source: text('source'),
    serialization: text('serialization'),
    countryOfOrigin: text('country_of_origin'),
    duration: text('duration'),
    publishedFrom: timestamp('published_from', { withTimezone: true }),
    publishedTo: timestamp('published_to', { withTimezone: true }),
    isAdult: boolean('is_adult').notNull().default(false),
  },
  (t) => [
    index('manga_year_idx').on(t.year),
    index('manga_type_idx').on(t.type),
    index('manga_score_idx').on(t.score),
    index('manga_status_idx').on(t.status),
    check(
      'manga_status_check',
      sql`${t.status} IS NULL OR ${t.status} IN ('currently_publishing', 'discontinued', 'finished', 'not_yet_published', 'on_hiatus')`
    ),
    // Magazine lookups: `serialization = producer_title.title` (correlated EXISTS).
    index('manga_serialization_idx').on(t.serialization),
    index('manga_title_lower_idx').on(sql`lower(${t.title})`),
    index('manga_title_english_lower_idx').on(sql`lower(${t.titleEnglish})`),
    // Index-only scans of the `safe` catalog (`NOT is_adult`), e.g. its counts.
    index('manga_safe_mal_id_idx').on(t.malId).where(sql`NOT ${t.isAdult}`),
    // Default safe list (`NOT is_adult ORDER BY score DESC NULLS LAST,
    // ranking ASC NULLS LAST, mal_id LIMIT n`): index-ordered, no sort.
    index('manga_list_score_idx')
      .on(t.score.desc().nullsLast(), t.ranking.asc().nullsLast(), t.malId)
      .where(sql`NOT ${t.isAdult}`),
    index('manga_members_mal_id_idx').on(t.members.desc().nullsLast(), t.malId),
    index('manga_publishing_popularity_rank_idx')
      .on(
        sql`((${t.status} = 'currently_publishing')) DESC NULLS LAST`,
        t.popularityRank
      )
      .where(sql`${t.popularityRank} > 0`),
    index('manga_title_trgm_idx').using('gin', t.title.op('gin_trgm_ops')),
    index('manga_title_english_trgm_idx').using(
      'gin',
      t.titleEnglish.op('gin_trgm_ops')
    ),
    index('manga_title_japanese_trgm_idx').using(
      'gin',
      t.titleJapanese.op('gin_trgm_ops')
    ),
  ]
)
export const mangaTitleSynonym = pgTable(
  'manga_title_synonym',
  {
    id: serial('id').primaryKey(),
    mangaId: integer('manga_id')
      .notNull()
      .references(() => manga.malId, { onDelete: 'cascade' }),
    title: text('title').notNull(),
  },
  (t) => [
    uniqueIndex('manga_title_synonym_manga_id_title_idx').on(
      t.mangaId,
      t.title
    ),
    index('manga_title_synonym_title_trgm_idx').using(
      'gin',
      t.title.op('gin_trgm_ops')
    ),
  ]
)
