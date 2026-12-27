/**
 * ESPEJO de `anidev-v2/src/lib/db/schemas/anime-media, manga-media, character-media, staff-media, artist-media, producer-media, music-media, episode-media` — anidev-v2 es el dueño del
 * DDL y el scraper solo lo refleja para escribir en la misma forma.
 *
 * No editar a mano: `bun run schema:mirror` (drift check: `bun run schema:mirror --check`).
 */

import { index, integer, pgTable, serial, text, type AnyPgColumn, uniqueIndex } from 'drizzle-orm/pg-core'
import { anime } from './anime.js'
import { manga } from './manga.js'
import { sql } from 'drizzle-orm'
import { character } from './character.js'
import { staff } from './staff.js'
import { artist } from './artist.js'
import { producer } from './producer.js'
import { music } from './music.js'
import { episode } from './episode.js'

export const animeMedia = pgTable(
  'anime_media',
  {
    id: serial('id').primaryKey(),
    animeId: integer('anime_id')
      .notNull()
      .references(() => anime.malId, { onDelete: 'cascade' }),
    mediaType: text('media_type').notNull(),
    src: text('src').notNull(),
    size: text('size'),
    source: text('source'),
    priority: integer('priority').notNull().default(100),
    language: text('language'),
    width: integer('width'),
    height: integer('height'),
  },
  (t) => [
    index('anime_media_anime_id_type_priority_idx').on(
      t.animeId,
      t.mediaType,
      t.priority
    ),
    // Exact source-URL lookup of the image search (S17).
    index('anime_media_src_idx').on(t.src),
    // Identidad natural: una fila por (entidad, tipo, url); las variantes
    // conviven porque cambia `src`. Da un target valido a ON CONFLICT.
    uniqueIndex('anime_media_entity_type_src_unique').on(
      t.animeId,
      t.mediaType,
      t.src
    ),
  ]
)

export const mangaMedia = pgTable(
  'manga_media',
  {
    id: serial('id').primaryKey(),
    mangaId: integer('manga_id')
      .notNull()
      .references(() => manga.malId, { onDelete: 'cascade' }),
    mediaType: text('media_type').notNull(),
    src: text('src').notNull(),
    size: text('size'),
    source: text('source'),
    priority: integer('priority').notNull().default(100),
  },
  (t) => [
    index('manga_media_manga_id_type_priority_idx').on(
      t.mangaId,
      t.mediaType,
      t.priority
    ),
    uniqueIndex('manga_media_entity_type_src_unique').on(
      t.mangaId,
      t.mediaType,
      t.src
    ),
  ]
)

export const characterMedia = pgTable(
  'character_media',
  {
    id: serial('id').primaryKey(),
    characterId: integer('character_id')
      .notNull()
      .references(() => character.malId, { onDelete: 'cascade' }),
    mediaType: text('media_type').notNull(),
    src: text('src').notNull(),
    size: text('size'),
    source: text('source'),
    priority: integer('priority').notNull().default(100),
    duplicateOf: integer('duplicate_of').references(
      (): AnyPgColumn => characterMedia.id,
      { onDelete: 'set null' }
    ),
  },
  (t) => [
    index('character_media_character_id_type_priority_idx').on(
      t.characterId,
      t.mediaType,
      t.priority
    ),
    uniqueIndex('character_media_entity_type_src_unique').on(
      t.characterId,
      t.mediaType,
      t.src
    ),
    // Keeps the self reference cheap to clear when rows are deleted.
    index('character_media_duplicate_of_idx')
      .on(t.duplicateOf)
      .where(sql`${t.duplicateOf} IS NOT NULL`),
  ]
)

export const staffMedia = pgTable(
  'staff_media',
  {
    id: serial('id').primaryKey(),
    staffId: integer('staff_id')
      .notNull()
      .references(() => staff.malId, { onDelete: 'cascade' }),
    mediaType: text('media_type').notNull(),
    src: text('src').notNull(),
    size: text('size'),
    source: text('source'),
    priority: integer('priority').notNull().default(100),
    duplicateOf: integer('duplicate_of').references(
      (): AnyPgColumn => staffMedia.id,
      { onDelete: 'set null' }
    ),
  },
  (t) => [
    index('staff_media_staff_id_type_priority_idx').on(
      t.staffId,
      t.mediaType,
      t.priority
    ),
    // Identidad natural: una fila por (entidad, tipo, url); las variantes
    // conviven porque cambia `src`. Da un target valido a ON CONFLICT.
    uniqueIndex('staff_media_entity_type_src_unique').on(
      t.staffId,
      t.mediaType,
      t.src
    ),
    // Keeps the self reference cheap to clear when rows are deleted.
    index('staff_media_duplicate_of_idx')
      .on(t.duplicateOf)
      .where(sql`${t.duplicateOf} IS NOT NULL`),
  ]
)

export const artistMedia = pgTable(
  'artist_media',
  {
    id: serial('id').primaryKey(),
    artistId: integer('artist_id')
      .notNull()
      .references(() => artist.id, { onDelete: 'cascade' }),
    mediaType: text('media_type').notNull(),
    src: text('src').notNull(),
    size: text('size'),
    source: text('source'),
    priority: integer('priority').notNull().default(100),
    duplicateOf: integer('duplicate_of').references(
      (): AnyPgColumn => artistMedia.id,
      { onDelete: 'set null' }
    ),
  },
  (t) => [
    index('artist_media_artist_id_type_priority_idx').on(
      t.artistId,
      t.mediaType,
      t.priority
    ),
    uniqueIndex('artist_media_entity_type_src_unique').on(
      t.artistId,
      t.mediaType,
      t.src
    ),
    // Keeps the self reference cheap to clear when rows are deleted.
    index('artist_media_duplicate_of_idx')
      .on(t.duplicateOf)
      .where(sql`${t.duplicateOf} IS NOT NULL`),
  ]
)

export const producerMedia = pgTable(
  'producer_media',
  {
    id: serial('id').primaryKey(),
    producerId: integer('producer_id')
      .notNull()
      .references(() => producer.malId, { onDelete: 'cascade' }),
    mediaType: text('media_type').notNull(),
    src: text('src').notNull(),
    size: text('size'),
    source: text('source'),
    priority: integer('priority').notNull().default(100),
  },
  (t) => [
    index('producer_media_producer_id_type_priority_idx').on(
      t.producerId,
      t.mediaType,
      t.priority
    ),
    uniqueIndex('producer_media_entity_type_src_unique').on(
      t.producerId,
      t.mediaType,
      t.src
    ),
  ]
)

export const musicMedia = pgTable(
  'music_media',
  {
    id: serial('id').primaryKey(),
    musicId: integer('music_id')
      .notNull()
      .references(() => music.id, { onDelete: 'cascade' }),
    mediaType: text('media_type').notNull(),
    src: text('src').notNull(),
    size: text('size'),
    source: text('source'),
    priority: integer('priority').notNull().default(100),
  },
  (t) => [
    index('music_media_music_id_type_priority_idx').on(
      t.musicId,
      t.mediaType,
      t.priority
    ),
    // Identidad natural: una fila por (entidad, tipo, url); las variantes
    // conviven porque cambia `src`. Da un target valido a ON CONFLICT.
    uniqueIndex('music_media_entity_type_src_unique').on(
      t.musicId,
      t.mediaType,
      t.src
    ),
  ]
)

export const episodeMedia = pgTable(
  'episode_media',
  {
    id: serial('id').primaryKey(),
    episodeId: integer('episode_id')
      .notNull()
      .references(() => episode.id, { onDelete: 'cascade' }),
    mediaType: text('media_type').notNull(),
    src: text('src').notNull(),
    size: text('size'),
    source: text('source'),
    priority: integer('priority').notNull().default(100),
  },
  (t) => [
    index('episode_media_episode_id_type_priority_idx').on(
      t.episodeId,
      t.mediaType,
      t.priority
    ),
    uniqueIndex('episode_media_entity_type_src_unique').on(
      t.episodeId,
      t.mediaType,
      t.src
    ),
  ]
)
