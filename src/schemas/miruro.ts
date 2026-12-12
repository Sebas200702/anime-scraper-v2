/**
 * Staging local del scraper para la fuente Miruro (change `miruro-source`).
 *
 * NO es un espejo de anidev-v2: este archivo vive fuera del mapa de
 * `scripts/mirrorSchema.ts` (mismo patrón scraper-local que `ingest.ts`); el
 * DDL es del scraper y las migraciones locales lo crean en `drizzle/`.
 */

import {
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core'

/**
 * Identidad de un título de Miruro por `anilist_id` (la columna que ya existe
 * en el catálogo). El `token` es un alias de ruteo opaco que se guarda tal
 * como llega (nunca se invierte ni sintetiza) para armar URLs minteables
 * `/watch/{token}/{slug}?ep={n}&audio={sub|dub}`. La disponibilidad Sub/Dub se
 * deriva de los conteos (`n <= subCount` / `n <= dubCount`), y `domain`
 * registra qué dominio sirvió la captura (Miruro rota dominios).
 */
export const miruroTitle = pgTable(
  'miruro_title',
  {
    id: serial('id').primaryKey(),
    token: text('token').notNull(),
    slug: text('slug').notNull(),
    anilistId: integer('anilist_id').notNull(),
    malId: integer('mal_id'),
    subCount: integer('sub_count').notNull(),
    dubCount: integer('dub_count').notNull(),
    domain: text('domain').notNull(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('miruro_title_token_unique').on(t.token),
    uniqueIndex('miruro_title_anilist_id_unique').on(t.anilistId),
  ]
)

export type MiruroTitle = typeof miruroTitle.$inferSelect
