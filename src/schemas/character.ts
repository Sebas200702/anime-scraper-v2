/**
 * ESPEJO de `anidev-v2/src/lib/db/schemas/character` — anidev-v2 es el dueño del
 * DDL y el scraper solo lo refleja para escribir en la misma forma.
 *
 * No editar a mano: `bun run schema:mirror` (drift check: `bun run schema:mirror --check`).
 */

import { sql } from 'drizzle-orm'
import { boolean, index, integer, pgTable, serial, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'
import { searchFoldIndex } from './search-fold-index.js'

export const character = pgTable(
  'character',
  {
    malId: integer('mal_id').primaryKey(),
    name: text('name').notNull(),
    nameKanji: text('name_kanji'),
    about: text('about'),
    anilistId: integer('anilist_id'),
    gender: text('gender'),
    dateOfBirth: timestamp('date_of_birth', { withTimezone: true }),
    bloodType: text('blood_type'),
    birthday: text('birthday'),
    height: integer('height'),
    weight: integer('weight'),
    age: text('age'),
    favorites: integer('favorites'),
    hairColor: text('hair_color'),
    eyeColor: text('eye_color'),
    isSafe: boolean('is_safe').default(true).notNull(),
  },
  (t) => [
    index('character_favorites_mal_id_idx').on(
      t.favorites.desc().nullsLast(),
      t.malId
    ),
    index('character_safe_mal_id_idx')
      .on(t.malId)
      .where(sql`${t.isSafe} AND ${t.name} NOT LIKE 'Personaje %'`),
    searchFoldIndex('character_name_fold_trgm_idx', t.name),
    index('character_name_kanji_trgm_idx').using(
      'gin',
      t.nameKanji.op('gin_trgm_ops')
    ),
  ]
)
export const characterNickname = pgTable(
  'character_nickname',
  {
    id: serial('id').primaryKey(),
    characterId: integer('character_id')
      .notNull()
      .references(() => character.malId, { onDelete: 'cascade' }),
    nickname: text('nickname').notNull(),
  },
  (t) => [
    uniqueIndex('character_nickname_unique').on(t.characterId, t.nickname),
  ]
)
