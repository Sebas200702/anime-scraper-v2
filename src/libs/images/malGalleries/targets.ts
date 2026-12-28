import { sql } from 'drizzle-orm'
import { db } from '../../db.js'
import type { GalleryKind } from './constants.js'

const ids = async (query: ReturnType<typeof sql>): Promise<number[]> => {
  const res = await db.execute(query)
  return res.rows.map((row) => Number((row as { id: number }).id))
}

/** Anime with no poster at all first (gaps), then every other one. */
const animeIds = () =>
  ids(sql`
    SELECT a.mal_id AS id FROM anime a
    ORDER BY EXISTS (
      SELECT 1 FROM anime_media m
      WHERE m.anime_id = a.mal_id AND m.media_type = 'poster'
    ), a.mal_id`)

/**
 * Main/Supporting characters first (missing portrait before the rest); the
 * remaining characters only with `allCharacters`.
 */
const characterIds = async (allCharacters: boolean) => {
  const missingFirst = sql`EXISTS (
    SELECT 1 FROM character_media m
    WHERE m.character_id = c.mal_id AND m.media_type = 'poster')`
  const roleMatch = sql`EXISTS (
    SELECT 1 FROM anime_character ac
    WHERE ac.character_id = c.mal_id AND ac.role IN ('Main', 'Supporting'))`
  const main = await ids(
    sql`SELECT c.mal_id AS id FROM "character" c WHERE ${roleMatch}
        ORDER BY ${missingFirst}, c.mal_id`
  )
  if (!allCharacters) return main
  const rest = await ids(
    sql`SELECT c.mal_id AS id FROM "character" c WHERE NOT ${roleMatch}
        ORDER BY ${missingFirst}, c.mal_id`
  )
  return [...main, ...rest]
}

/** Staff used by an anime credit or a voice-acting role, no portrait first. */
const peopleIds = () =>
  ids(sql`
    SELECT s.mal_id AS id FROM staff s
    WHERE EXISTS (SELECT 1 FROM anime_staff x WHERE x.staff_id = s.mal_id)
       OR EXISTS (SELECT 1 FROM character_voice_actor v WHERE v.staff_id = s.mal_id)
    ORDER BY EXISTS (
      SELECT 1 FROM staff_media m
      WHERE m.staff_id = s.mal_id AND m.media_type = 'poster'
        AND m.source IS DISTINCT FROM 'x'
    ), s.mal_id`)

/** Ordered MAL ids to visit for a gallery kind. */
export const loadTargets = (
  kind: GalleryKind,
  allCharacters: boolean
): Promise<number[]> => {
  if (kind === 'anime') return animeIds()
  if (kind === 'character') return characterIds(allCharacters)
  return peopleIds()
}
