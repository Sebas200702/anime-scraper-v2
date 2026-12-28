/** The profile links of every staff biography, read once per run. */
import { sql } from 'drizzle-orm'
import type { db as Database } from '../../db.js'
import { readBiography } from '../../entity-facts/biography.js'
import type { Claimed } from '../../entity-facts/social.js'

export type BiographyLink = Claimed & { id: number }

export const biographyLinks = (db: typeof Database) => {
  let all: Promise<BiographyLink[]> | undefined
  const read = async () => {
    const { rows } = await db.execute(sql`SELECT mal_id AS id, about FROM staff
      WHERE about <> '' ORDER BY mal_id`)
    return rows.flatMap((row) => {
      const id = Number(row.id)
      return readBiography('staff', String(row.about)).links.map((link) => ({
        ...link,
        id,
        person: id,
      }))
    })
  }
  return () => (all ??= read())
}
