import { sql } from 'drizzle-orm'
import { db } from '../../db.js'

/**
 * Selección de objetivos desde la DB local. Primero lo que más falta, para que
 * `--limit` cubra primero los huecos.
 */

const limitClause = (limit?: number) =>
  limit && limit > 0 ? sql`LIMIT ${limit}` : sql``

const rows = async <T>(query: ReturnType<typeof sql>): Promise<T[]> =>
  (await db.execute(query)).rows as T[]

/** Anime con `kitsu_id` único (un id compartido por dos anime es ambiguo). */
export const animeTargets = async (limit?: number) =>
  rows<{ anime_id: number; kitsu_id: number }>(sql`
    SELECT t.anime_id, t.kitsu_id
    FROM (
      SELECT anime_id, kitsu_id,
             count(*) OVER (PARTITION BY kitsu_id) AS shared
      FROM anime_external_ids WHERE kitsu_id IS NOT NULL
    ) t
    WHERE t.shared = 1
    ORDER BY NOT EXISTS (
      SELECT 1 FROM anime_media m
      WHERE m.anime_id = t.anime_id AND m.media_type = 'banner'
    ) DESC, t.anime_id
    ${limitClause(limit)}
  `)

/** Manga sin portada primero. */
export const mangaTargets = async (limit?: number) =>
  rows<{ mal_id: number }>(sql`
    SELECT m.mal_id FROM manga m
    ORDER BY NOT EXISTS (
      SELECT 1 FROM manga_media mm
      WHERE mm.manga_id = m.mal_id AND mm.media_type = 'cover'
    ) DESC, m.mal_id
    ${limitClause(limit)}
  `)

/** Staff sin foto y usado (voz o equipo de anime) primero, luego el resto. */
export const staffTargets = async (limit?: number) =>
  rows<{ mal_id: number }>(sql`
    SELECT s.mal_id FROM staff s
    ORDER BY
      NOT EXISTS (SELECT 1 FROM staff_media sm WHERE sm.staff_id = s.mal_id
        AND sm.source IS DISTINCT FROM 'x') DESC,
      (EXISTS (SELECT 1 FROM character_voice_actor v WHERE v.staff_id = s.mal_id)
       OR EXISTS (SELECT 1 FROM anime_staff a WHERE a.staff_id = s.mal_id)) DESC,
      s.mal_id
    ${limitClause(limit)}
  `)

/** Conteos de cobertura para el antes/después. */
export const coverage = async () => {
  const [row] = await rows<Record<string, number>>(sql`
    SELECT
      (SELECT count(DISTINCT anime_id) FROM anime_media WHERE media_type = 'banner')::int AS anime_with_banner,
      (SELECT count(DISTINCT anime_id) FROM anime_media WHERE media_type = 'poster')::int AS anime_with_poster,
      (SELECT count(DISTINCT manga_id) FROM manga_media WHERE media_type = 'cover')::int AS manga_with_cover,
      (SELECT count(DISTINCT manga_id) FROM manga_media WHERE media_type = 'banner')::int AS manga_with_banner,
      (SELECT count(DISTINCT staff_id) FROM staff_media)::int AS staff_with_image,
      (SELECT count(DISTINCT character_id) FROM character_media)::int AS characters_with_image,
      (SELECT count(*) FROM manga_external_ids WHERE kitsu_id IS NOT NULL)::int AS manga_kitsu_ids
  `)
  return row ?? {}
}
