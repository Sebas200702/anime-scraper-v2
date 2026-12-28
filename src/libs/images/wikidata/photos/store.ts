/** The app's credit columns, which the schema mirror may not declare yet. */
import { sql } from 'drizzle-orm'
import type { db as Database } from '../../../db.js'
import type { CreditedMedia } from './credit.js'

export type CreditTable = 'artist_media' | 'staff_media'

const OWNER = { artist_media: 'artist_id', staff_media: 'staff_id' }

export const hasCreditColumns = async (
  db: typeof Database,
  table: CreditTable
): Promise<boolean> => {
  const found = await db.execute(sql`SELECT count(*)::int AS n
    FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = ${table}
      AND column_name IN ('license', 'license_url', 'author', 'file_page_url')`)
  return Number(found.rows[0]?.n) === 4
}

/** One statement: a picture never lands without its credit. */
export const insertCredited = async (
  db: typeof Database,
  table: CreditTable,
  rows: CreditedMedia[]
): Promise<number> => {
  const values = rows.map(
    (
      r
    ) => sql`(${r.entityId}, ${r.mediaType}, ${r.src}, ${r.source ?? 'wikidata'},
      ${r.priority ?? 50}, ${r.license}, ${r.licenseUrl}, ${r.author}, ${r.filePageUrl})`
  )
  const done = await db.execute(sql`INSERT INTO ${sql.identifier(table)}
    (${sql.identifier(OWNER[table])}, media_type, src, source, priority,
      license, license_url, author, file_page_url)
    VALUES ${sql.join(values, sql`, `)}
    ON CONFLICT DO NOTHING RETURNING id`)
  return done.rows.length
}
