/**
 * ESPEJO de `anidev-v2/src/lib/db/schemas/entity-fact` — anidev-v2 es el dueño del
 * DDL y el scraper solo lo refleja para escribir en la misma forma.
 *
 * No editar a mano: `bun run schema:mirror` (drift check: `bun run schema:mirror --check`).
 */

import { sql } from 'drizzle-orm'
import { check, integer, jsonb, pgTable, primaryKey, smallint, text, type AnyPgColumn, type PgColumnBuilderBase } from 'drizzle-orm/pg-core'
import { artist } from './artist.js'
import { character } from './character.js'
import { magazine } from './magazine.js'
import { producer } from './producer.js'
import { staff } from './staff.js'

function factTable<Extra extends Record<string, PgColumnBuilderBase>>(
  name: string,
  ownerColumn: string,
  owner: () => AnyPgColumn,
  kinds: readonly string[],
  extra: Extra = {} as Extra
) {
  const list = sql.raw(kinds.map((kind) => `'${kind}'`).join(', '))
  return pgTable(
    name,
    {
      ownerId: integer(ownerColumn)
        .notNull()
        .references(owner, { onDelete: 'cascade' }),
      kind: text('kind').notNull(),
      value: text('value').notNull(),
      position: smallint('position').notNull().default(0),
      source: text('source').notNull(),
      ...extra,
    },
    (t) => [
      primaryKey({
        name: `${name}_pk`,
        columns: [t.ownerId, t.kind, t.value],
      }),
      check(`${name}_kind_check`, sql`${t.kind} IN (${list})`),
    ]
  )
}
export const staffFact = factTable(
  'staff_fact',
  'staff_id',
  () => staff.malId,
  [
    'occupation',
    'education',
    'agency',
    'award',
    'notable_work',
    'hobby',
    'alias',
  ],
  { details: jsonb('details') }
)
export const artistFact = factTable(
  'artist_fact',
  'artist_id',
  () => artist.id,
  ['occupation', 'genre', 'instrument', 'label', 'agency', 'award', 'alias'],
  { details: jsonb('details') }
)
export const characterFact = factTable(
  'character_fact',
  'character_id',
  () => character.malId,
  [
    'occupation',
    'affiliation',
    'species',
    'like',
    'dislike',
    'hobby',
    'creator',
    'first_appearance',
    'alias',
  ]
)
export const producerFact = factTable(
  'producer_fact',
  'producer_id',
  () => producer.malId,
  ['founder', 'parent', 'owner', 'alias']
)
export const magazineFact = factTable(
  'magazine_fact',
  'magazine_id',
  () => magazine.malId,
  ['founder', 'parent', 'owner', 'alias']
)
