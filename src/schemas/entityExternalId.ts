/**
 * ESPEJO de `anidev-v2/src/lib/db/schemas/entity-external-id` — anidev-v2 es el dueño del
 * DDL y el scraper solo lo refleja para escribir en la misma forma.
 *
 * No editar a mano: `bun run schema:mirror` (drift check: `bun run schema:mirror --check`).
 */

import {
  type AnyPgColumn,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
} from 'drizzle-orm/pg-core'
import { character } from './character.js'
import { magazine } from './magazine.js'
import { producer } from './producer.js'
import { staff } from './staff.js'

function externalIdTable(
  name: string,
  ownerColumn: string,
  owner: () => AnyPgColumn
) {
  return pgTable(
    name,
    {
      ownerId: integer(ownerColumn)
        .notNull()
        .references(owner, { onDelete: 'cascade' }),
      source: text('source').notNull(),
      value: text('value').notNull(),
    },
    (t) => [
      primaryKey({
        name: `${name}_pk`,
        columns: [t.ownerId, t.source, t.value],
      }),
      index(`${name}_source_value_idx`).on(t.source, t.value),
    ]
  )
}
export const staffExternalId = externalIdTable(
  'staff_external_id',
  'staff_id',
  () => staff.malId
)
export const characterExternalId = externalIdTable(
  'character_external_id',
  'character_id',
  () => character.malId
)
export const producerExternalId = externalIdTable(
  'producer_external_id',
  'producer_id',
  () => producer.malId
)
export const magazineExternalId = externalIdTable(
  'magazine_external_id',
  'magazine_id',
  () => magazine.malId
)
