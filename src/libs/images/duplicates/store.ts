/** Entities with two or more images, their rows, and the marks. */
import { sql } from 'drizzle-orm'
import { db } from '../../db.js'
import type { Mark, MediaRow } from './decide.js'
import type { Entity, Table } from './run.js'

const names = {
  character: { media: 'character_media', fk: 'character_id' },
  staff: { media: 'staff_media', fk: 'staff_id' },
  artist: { media: 'artist_media', fk: 'artist_id' },
} as const

const list = async (query: ReturnType<typeof sql>): Promise<Entity[]> =>
  (await db.execute(query)).rows as unknown as Entity[]

/**
 * Main characters by favourites, voice actors by number of roles
 * (`staff.favorites` is empty), artists, then the other characters and staff.
 */
export const loadEntities = async (): Promise<Entity[]> => {
  const many = (table: Table) => {
    const { media, fk } = names[table]
    return sql.raw(
      `SELECT ${fk} AS id FROM ${media} GROUP BY ${fk} HAVING count(*) > 1`
    )
  }
  const mains = await list(sql`
    SELECT 'character' AS table, c.mal_id AS id FROM (${many('character')}) m
    JOIN character c ON c.mal_id = m.id
    WHERE EXISTS (SELECT 1 FROM anime_character a WHERE a.character_id = c.mal_id AND a.role = 'Main')
    ORDER BY c.favorites DESC NULLS LAST, c.mal_id`)
  const voices = await list(sql`
    SELECT 'staff' AS table, m.id FROM (${many('staff')}) m
    JOIN (SELECT staff_id, count(*) AS roles FROM character_voice_actor GROUP BY staff_id) v
      ON v.staff_id = m.id
    ORDER BY v.roles DESC, m.id`)
  const artists = await list(
    sql`SELECT 'artist' AS table, m.id FROM (${many('artist')}) m ORDER BY m.id`
  )
  const characters = await list(sql`
    SELECT 'character' AS table, c.mal_id AS id FROM (${many('character')}) m
    JOIN character c ON c.mal_id = m.id
    ORDER BY c.favorites DESC NULLS LAST, c.mal_id`)
  const staff = await list(
    sql`SELECT 'staff' AS table, m.id FROM (${many('staff')}) m ORDER BY m.id`
  )
  const seen = new Set<string>()
  return [...mains, ...voices, ...artists, ...characters, ...staff].filter(
    (e) => {
      const key = `${e.table}:${e.id}`
      return !seen.has(key) && seen.add(key)
    }
  )
}

/** Image rows of one entity (every stored row is a `poster` or `picture`). */
export const loadRows = async (
  table: Table,
  id: number
): Promise<MediaRow[]> => {
  const { media, fk } = names[table]
  return (
    await db.execute(sql`
      SELECT id, src, priority, duplicate_of AS "duplicateOf"
      FROM ${sql.raw(media)}
      WHERE ${sql.raw(fk)} = ${id} AND media_type IN ('poster', 'picture')`)
  ).rows as unknown as MediaRow[]
}

export const markDuplicates = async (
  table: Table,
  marks: Mark[]
): Promise<Mark[]> => {
  const media = sql.raw(names[table].media)
  const done: Mark[] = []
  for (const mark of marks) {
    const res = await db.execute(sql`
      UPDATE ${media} SET duplicate_of = ${mark.keeper}
      WHERE id = ${mark.id} AND duplicate_of IS NULL`)
    if (res.rowCount) done.push(mark)
  }
  return done
}
