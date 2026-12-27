/** Database reads and writes of the artist image run. */
import { eq, sql } from 'drizzle-orm'
import { artistExternalIds } from '../../../schemas/artistExternal.js'
import { db } from '../../db.js'
import type { StaffRow } from './link.js'
import type { LoadedRow } from './merged.js'
import type { IdRow, IdWrites } from './plan.js'

const rows = async <T>(query: ReturnType<typeof sql>): Promise<T[]> =>
  (await db.execute(query)).rows as T[]

export const hasTable = async (name: string): Promise<boolean> =>
  (
    await rows<{ ok: boolean }>(
      sql`SELECT to_regclass(${name}) IS NOT NULL AS ok`
    )
  )[0]?.ok ?? false

export const loadArtistRows = async (): Promise<LoadedRow[]> =>
  rows<LoadedRow>(sql`
    SELECT a.id, a.name, a.mal_id AS "malId",
      -- through jsonb: the column does not exist on every database
      (to_jsonb(a)->>'merged_into')::int AS "mergedInto",
      COALESCE(array_agg(DISTINCT am.anime_id) FILTER (WHERE am.anime_id IS NOT NULL), '{}') AS "animeIds",
      COALESCE(array_agg(DISTINCT m.title) FILTER (WHERE m.title IS NOT NULL), '{}') AS titles
    FROM artist a
    LEFT JOIN music_artist ma ON ma.artist_id = a.id
    LEFT JOIN music m ON m.id = ma.music_id
    LEFT JOIN anime_music am ON am.music_id = ma.music_id
    GROUP BY a.id ORDER BY a.id`)

export const loadStaffRows = async (): Promise<StaffRow[]> =>
  rows<StaffRow>(sql`
    WITH work AS (
      SELECT staff_id, anime_id FROM anime_staff
      UNION SELECT v.staff_id, ac.anime_id FROM character_voice_actor v
        JOIN anime_character ac ON ac.character_id = v.character_id
    ), works AS (
      SELECT staff_id, array_agg(anime_id) AS ids FROM work GROUP BY staff_id
    ), alt AS (
      SELECT staff_id, array_agg(name) AS names FROM staff_alternative_name GROUP BY staff_id
    )
    SELECT s.mal_id AS "malId", array_prepend(s.name, COALESCE(alt.names, '{}')) AS names,
      s.anilist_id AS "anilistId", works.ids AS "animeIds",
      EXISTS (SELECT 1 FROM staff_media m WHERE m.staff_id = s.mal_id
        AND m.source IS DISTINCT FROM 'x') AS "hasImage"
    FROM staff s
    JOIN works ON works.staff_id = s.mal_id
    LEFT JOIN alt ON alt.staff_id = s.mal_id`)

export const loadExternalIds = async (): Promise<Map<number, IdRow>> => {
  if (!(await hasTable('artist_external_ids'))) return new Map()
  const found = await db.select().from(artistExternalIds)
  return new Map(found.map((r) => [r.artistId, r as IdRow]))
}

export const loadArtistMedia = async (): Promise<Set<string>> => {
  if (!(await hasTable('artist_media'))) return new Set()
  const found = await rows<{ k: string }>(
    sql`SELECT artist_id || '|' || src AS k FROM artist_media`
  )
  return new Set(found.map((r) => r.k))
}

export const writeExternalIds = async ({ inserts, updates }: IdWrites) =>
  db.transaction(async (tx) => {
    for (let i = 0; i < inserts.length; i += 500)
      await tx.insert(artistExternalIds).values(inserts.slice(i, i + 500))
    for (const u of updates)
      await tx
        .update(artistExternalIds)
        .set({ ...u.set, updatedAt: new Date() })
        .where(eq(artistExternalIds.artistId, u.artistId))
  })

/** Sets `mal_id` only where it is NULL and no other row holds it. */
export const writeLinks = async (
  links: { artistId: number; malId: number }[]
): Promise<{ artistId: number; malId: number }[]> =>
  db.transaction(async (tx) => {
    const done: { artistId: number; malId: number }[] = []
    for (const l of links) {
      const res = await tx.execute(sql`
        UPDATE artist SET mal_id = ${l.malId}
        WHERE id = ${l.artistId} AND mal_id IS NULL
          AND to_jsonb(artist)->>'merged_into' IS NULL
          AND NOT EXISTS (SELECT 1 FROM artist x WHERE x.mal_id = ${l.malId})`)
      if (res.rowCount) done.push(l)
    }
    return done
  })
