import { sql } from 'drizzle-orm'
import { mediaRepository } from '../../../repositories/media.js'
import { db } from '../../db.js'
import {
  ANIDB_CHARACTER_PRIORITY,
  ANIDB_SOURCE,
  anidbCharacterImageUrl,
} from './constants.js'
import type { CastMember } from './match.js'

type Row = Record<string, unknown>

/** MAL anime ids that have a cast, most popular first. */
export const loadCastAnimeIds = async (): Promise<number[]> => {
  const { rows } = await db.execute(sql`
    SELECT a.mal_id FROM anime a
    WHERE EXISTS (SELECT 1 FROM anime_character ac WHERE ac.anime_id = a.mal_id)
    ORDER BY a.members DESC NULLS LAST, a.mal_id`)
  return rows.map((r) => Number((r as Row).mal_id))
}

export const loadCast = async (animeId: number): Promise<CastMember[]> => {
  const { rows } = await db.execute(sql`
    SELECT DISTINCT c.mal_id, c.name FROM anime_character ac
    JOIN character c ON c.mal_id = ac.character_id
    WHERE ac.anime_id = ${animeId}`)
  return rows.map((r) => ({
    characterId: Number((r as Row).mal_id),
    name: String((r as Row).name),
  }))
}

/** `anidb_id` assignments today: character → aid and aid → character. */
export const loadAnidbIds = async () => {
  const { rows } = await db.execute(
    sql`SELECT character_id, anidb_id FROM character_external WHERE anidb_id IS NOT NULL`
  )
  const byCharacter = new Map<number, number>()
  const byAnidb = new Map<number, number>()
  for (const r of rows) {
    const { character_id, anidb_id } = r as Row
    byCharacter.set(Number(character_id), Number(anidb_id))
    byAnidb.set(Number(anidb_id), Number(character_id))
  }
  return { byCharacter, byAnidb }
}

/** Inserts a poster row (S1 detector applies inside `saveMedia`). */
export const saveAnidbImage = (characterId: number, picture: string) =>
  mediaRepository.saveMedia(
    [
      {
        entityType: 'character',
        entityId: characterId,
        mediaType: 'poster',
        src: anidbCharacterImageUrl(picture),
        size: null,
        source: ANIDB_SOURCE,
        priority: ANIDB_CHARACTER_PRIORITY,
      },
    ],
    ANIDB_SOURCE
  )

/** Sets `anidb_id` only when currently NULL. True when a row changed. */
export const setAnidbId = async (
  characterId: number,
  anidbId: number
): Promise<boolean> => {
  const { rowCount } = await db.execute(sql`
    INSERT INTO character_external (character_id, anidb_id, created_at, updated_at)
    VALUES (${characterId}, ${anidbId}, now(), now())
    ON CONFLICT (character_id) DO UPDATE
      SET anidb_id = EXCLUDED.anidb_id, updated_at = now()
      WHERE character_external.anidb_id IS NULL`)
  return (rowCount ?? 0) > 0
}
