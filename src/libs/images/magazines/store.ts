/** Magazine reads and writes. The table comes from app migration 0059. */
import { sql } from 'drizzle-orm'
import { db } from '../../db.js'
import type { LogoRow, Magazine } from './run.js'

export const loadMagazines = async (): Promise<Magazine[]> =>
  (
    await db.execute(sql`
    SELECT m.mal_id AS "magazineId", m.name, e.value AS qid
    FROM magazine m
    JOIN magazine_external_id e ON e.magazine_id = m.mal_id AND e.source = 'wikidata'
    WHERE NOT EXISTS (SELECT 1 FROM magazine_media x
      WHERE x.magazine_id = m.mal_id AND x.media_type = 'logo')
    ORDER BY m.mal_id`)
  ).rows as unknown as Magazine[]

export const writeLogos = async (rows: LogoRow[]): Promise<number> =>
  db.transaction(async (tx) => {
    let done = 0
    for (const r of rows) {
      const res = await tx.execute(sql`
        INSERT INTO magazine_media (magazine_id, media_type, src, source,
          license, license_url, author, file_page_url)
        VALUES (${r.magazineId}, 'logo', ${r.src}, 'wikimedia',
          ${r.license}, ${r.licenseUrl}, ${r.author}, ${r.filePageUrl})
        ON CONFLICT (magazine_id, media_type, src) DO NOTHING`)
      done += res.rowCount ?? 0
    }
    return done
  })
