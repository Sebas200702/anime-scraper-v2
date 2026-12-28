import { sql } from 'drizzle-orm'
import { db } from '../../db.js'
import { rowsOf } from './rowsOf.js'

export interface VoiceRoleRow {
  characterId: number
  anilistCharacterId: number
  staffId: number
  language: string
  hasImage: boolean
}

/** Our voice roles for staff without an AniList id whose character has one. */
export const loadVoiceRoles = async (): Promise<VoiceRoleRow[]> => {
  const rows = await rowsOf<{
    character_id: number
    anilist_id: number
    staff_id: number
    language: string
    has_image: boolean
  }>(sql`
    SELECT cva.character_id, ce.anilist_id, cva.staff_id, cva.language,
           EXISTS (SELECT 1 FROM staff_media m WHERE m.staff_id = s.mal_id
             AND m.source IS DISTINCT FROM 'x') AS has_image
    FROM character_voice_actor cva
    JOIN character_external ce
      ON ce.character_id = cva.character_id AND ce.anilist_id IS NOT NULL
    JOIN staff s ON s.mal_id = cva.staff_id
    WHERE s.anilist_id IS NULL`)
  return rows.map((r) => ({
    characterId: r.character_id,
    anilistCharacterId: r.anilist_id,
    staffId: r.staff_id,
    language: r.language,
    hasImage: r.has_image,
  }))
}

export interface AnimeStaffRow {
  animeId: number
  anilistAnimeId: number
  staffId: number
  hasImage: boolean
}

export const loadAnimeStaff = async (): Promise<AnimeStaffRow[]> => {
  const rows = await rowsOf<{
    anime_id: number
    anilist_id: number
    staff_id: number
    has_image: boolean
  }>(sql`
    SELECT DISTINCT ast.anime_id, ae.anilist_id, ast.staff_id,
           EXISTS (SELECT 1 FROM staff_media m WHERE m.staff_id = s.mal_id
             AND m.source IS DISTINCT FROM 'x') AS has_image
    FROM anime_staff ast
    JOIN anime_external_ids ae
      ON ae.anime_id = ast.anime_id AND ae.anilist_id IS NOT NULL
    JOIN staff s ON s.mal_id = ast.staff_id
    WHERE s.anilist_id IS NULL`)
  return rows.map((r) => ({
    animeId: r.anime_id,
    anilistAnimeId: r.anilist_id,
    staffId: r.staff_id,
    hasImage: r.has_image,
  }))
}

/** Every known spelling of each staff (name, given+family, alternatives). */
export const loadStaffNames = async (
  ids: number[]
): Promise<Map<number, string[]>> => {
  const out = new Map<number, string[]>()
  if (ids.length === 0) return out
  const list = sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `
  )
  const main = await rowsOf<{
    mal_id: number
    name: string
    given_name: string | null
    family_name: string | null
  }>(
    sql`SELECT mal_id, name, given_name, family_name FROM staff WHERE mal_id IN (${list})`
  )
  for (const r of main) {
    const names = [r.name]
    if (r.given_name && r.family_name)
      names.push(`${r.given_name} ${r.family_name}`)
    out.set(r.mal_id, names)
  }
  const alts = await rowsOf<{ staff_id: number; name: string }>(
    sql`SELECT staff_id, name FROM staff_alternative_name WHERE staff_id IN (${list})`
  )
  for (const r of alts) out.get(r.staff_id)?.push(r.name)
  return out
}

/**
 * Sets `staff.anilist_id` only where it is still NULL, never an id another row
 * holds or two pairs claim; returns rows changed.
 */
export const setStaffAnilistIds = async (
  pairs: { staffId: number; anilistStaffId: number }[]
): Promise<number> => {
  const claims = new Map<number, Set<number>>()
  for (const p of pairs)
    claims.set(
      p.anilistStaffId,
      (claims.get(p.anilistStaffId) ?? new Set()).add(p.staffId)
    )
  const free = pairs.filter((p) => claims.get(p.anilistStaffId)!.size === 1)
  let changed = 0
  for (let i = 0; i < free.length; i += 500) {
    const values = sql.join(
      free
        .slice(i, i + 500)
        .map((p) => sql`(${p.staffId}::int, ${p.anilistStaffId}::int)`),
      sql`, `
    )
    const res = await db.execute(sql`
      UPDATE staff SET anilist_id = v.aid
      FROM (VALUES ${values}) AS v(id, aid)
      WHERE staff.mal_id = v.id AND staff.anilist_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM staff o WHERE o.anilist_id = v.aid)`)
    changed += res.rowCount ?? 0
  }
  return changed
}
