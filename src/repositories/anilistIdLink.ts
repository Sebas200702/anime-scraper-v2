import { sql } from 'drizzle-orm'
import { db } from '../libs/db.js'

/** Resolución MAL → AniList de un anime; `anilistId: null` = limpiar el enlace. */
export interface AnilistLink {
  animeId: number
  anilistId: number | null
}

/**
 * Decide el `anilist_id` de un anime desde `Media(idMal:)`. AniList manda: si
 * no devuelve nada o el medio apunta a otro id de MAL (o a ninguno), el enlace
 * es ambiguo y queda en null en vez de arrastrar uno ajeno.
 */
export const decideAnilistLink = (
  animeId: number,
  media: { id: number; idMal: number | null } | null | undefined
): AnilistLink => ({
  animeId,
  anilistId: media && media.idMal === animeId ? media.id : null,
})

/**
 * Aplica enlaces resueltos **solo donde hay conflicto**: el anime ya comparte
 * `anilist_id` con otra fila, o el id resuelto lo tiene otra fila. Un refresh
 * normal de banners no reescribe enlaces sanos. Al fijar el id X para A, las
 * demás filas con X se limpian (AniList dice que X es de A).
 */
export const applyAnilistLinks = async (
  links: AnilistLink[]
): Promise<number> => {
  let changed = 0
  await db.transaction(async (tx) => {
    for (const { animeId, anilistId } of links) {
      const conflict = await tx.execute(sql`
        SELECT 1
        FROM anime_external_ids x
        WHERE x.anilist_id IS NOT NULL
          AND x.anime_id <> ${animeId}
          AND x.anilist_id IN (
            SELECT anilist_id FROM anime_external_ids WHERE anime_id = ${animeId}
            UNION SELECT ${anilistId}::int WHERE ${anilistId}::int IS NOT NULL
          )
        LIMIT 1
      `)
      if (conflict.rows.length === 0) continue
      if (anilistId === null) {
        const r = await tx.execute(sql`
          UPDATE anime_external_ids SET anilist_id = NULL, updated_at = now()
          WHERE anime_id = ${animeId} AND anilist_id IS NOT NULL
        `)
        changed += r.rowCount ?? 0
        continue
      }
      await tx.execute(sql`
        UPDATE anime_external_ids SET anilist_id = NULL, updated_at = now()
        WHERE anilist_id = ${anilistId} AND anime_id <> ${animeId}
      `)
      const r = await tx.execute(sql`
        INSERT INTO anime_external_ids (anime_id, anilist_id, created_at, updated_at)
        VALUES (${animeId}, ${anilistId}, now(), now())
        ON CONFLICT (anime_id) DO UPDATE
        SET anilist_id = excluded.anilist_id, updated_at = now()
        WHERE anime_external_ids.anilist_id IS DISTINCT FROM excluded.anilist_id
      `)
      changed += r.rowCount ?? 0
    }
  })
  return changed
}
