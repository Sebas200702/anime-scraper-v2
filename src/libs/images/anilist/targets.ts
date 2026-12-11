import { sql } from 'drizzle-orm'
import { rowsOf } from './rowsOf.js'

/** Read-only selection of what to ask AniList about. */

export interface CharacterTarget {
  characterId: number
  anilistId: number
}

/** Missing-image characters first; skips ones that already have an AniList row. */
export const loadCharacterTargets = async (
  limit: number | undefined,
  includeStored: boolean
): Promise<CharacterTarget[]> => {
  const rows = await rowsOf<{ character_id: number; anilist_id: number }>(sql`
    SELECT ce.character_id, ce.anilist_id
    FROM character_external ce
    WHERE ce.anilist_id IS NOT NULL
      AND (${includeStored} OR NOT EXISTS (
        SELECT 1 FROM character_media m
        WHERE m.character_id = ce.character_id
          AND (m.source = 'anilist' OR m.src LIKE '%anilistcdn%')))
    ORDER BY EXISTS (SELECT 1 FROM character_media m WHERE m.character_id = ce.character_id),
             ce.character_id
    ${limit ? sql`LIMIT ${limit}` : sql``}`)
  return rows.map((r) => ({
    characterId: r.character_id,
    anilistId: r.anilist_id,
  }))
}

export interface MangaTarget {
  mangaId: number
  anilistId: number
}

export const loadMangaTargets = async (
  limit: number | undefined
): Promise<MangaTarget[]> => {
  const rows = await rowsOf<{ manga_id: number; anilist_id: number }>(sql`
    SELECT me.manga_id, me.anilist_id
    FROM manga_external_ids me
    WHERE me.anilist_id IS NOT NULL
      AND (NOT EXISTS (SELECT 1 FROM manga_media m WHERE m.manga_id = me.manga_id
                         AND m.media_type = 'cover' AND m.source = 'anilist')
        OR NOT EXISTS (SELECT 1 FROM manga_media m WHERE m.manga_id = me.manga_id
                         AND m.media_type = 'banner' AND m.source = 'anilist'))
    ORDER BY NOT EXISTS (SELECT 1 FROM manga_media m WHERE m.manga_id = me.manga_id
                           AND m.media_type = 'cover'), me.manga_id
    ${limit ? sql`LIMIT ${limit}` : sql``}`)
  return rows.map((r) => ({ mangaId: r.manga_id, anilistId: r.anilist_id }))
}
