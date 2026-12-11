import { sql } from 'drizzle-orm'
import { MEDIA_SOURCE_PRIORITY } from '../../../config/sources.js'
import { mediaRepository } from '../../../repositories/media.js'
import { isProviderPlaceholderUrl } from '../../../shared/imagePlaceholders.js'
import type { NewMedia } from '../../../types/index.js'
import { db } from '../../db.js'

export const SOURCE = 'kitsu'

export interface MangaMediaRow {
  mangaId: number
  mediaType: 'cover' | 'banner'
  src: string
  size: string | null
}

/** Destino de las escrituras; `--dry` usa uno que no toca la DB. */
export interface KitsuSink {
  saveMedia: (items: NewMedia[]) => Promise<number>
  saveMangaMedia: (rows: MangaMediaRow[]) => Promise<number>
  fillMangaKitsuIds: (
    pairs: { mangaId: number; kitsuId: number }[]
  ) => Promise<number>
  existingIds: (
    table: 'character' | 'staff',
    ids: number[]
  ) => Promise<Set<number>>
}

const values = <T>(rows: T[], tuple: (row: T) => ReturnType<typeof sql>) =>
  sql.join(rows.map(tuple), sql`, `)

/**
 * `saveMedia` no enruta `manga` (no tiene tabla en su mapa), así que el manga
 * se inserta aquí con la misma regla: nunca pisa (ON CONFLICT DO NOTHING en la
 * identidad natural) y nunca guarda un placeholder (S1).
 */
export const saveMangaMedia = async (rows: MangaMediaRow[]) => {
  const real = rows.filter((r) => !isProviderPlaceholderUrl(r.src))
  if (real.length === 0) return 0
  const priority = MEDIA_SOURCE_PRIORITY[SOURCE] ?? 100
  const result = await db.execute(sql`
    INSERT INTO manga_media (manga_id, media_type, src, size, source, priority)
    SELECT v.manga_id, v.media_type, v.src, v.size, ${SOURCE}::text, ${priority}::int
    FROM (VALUES ${values(
      real,
      (r) =>
        sql`(${r.mangaId}::int, ${r.mediaType}::text, ${r.src}::text, ${r.size}::text)`
    )}) AS v(manga_id, media_type, src, size)
    ON CONFLICT (manga_id, media_type, src) DO NOTHING
  `)
  return result.rowCount ?? 0
}

/** Rellena `kitsu_id` solo donde está NULL (crea la fila si no existe). */
export const fillMangaKitsuIds = async (
  pairs: { mangaId: number; kitsuId: number }[]
) => {
  if (pairs.length === 0) return 0
  const result = await db.execute(sql`
    INSERT INTO manga_external_ids (manga_id, kitsu_id, created_at, updated_at)
    SELECT v.manga_id, v.kitsu_id, now(), now()
    FROM (VALUES ${values(pairs, (p) => sql`(${p.mangaId}::int, ${p.kitsuId}::int)`)}) AS v(manga_id, kitsu_id)
    ON CONFLICT (manga_id) DO UPDATE
      SET kitsu_id = EXCLUDED.kitsu_id, updated_at = now()
      WHERE manga_external_ids.kitsu_id IS NULL
  `)
  return result.rowCount ?? 0
}

export const existingIds = async (
  table: 'character' | 'staff',
  ids: number[]
) => {
  if (ids.length === 0) return new Set<number>()
  const result = await db.execute(
    sql`SELECT mal_id FROM ${sql.raw(table)} WHERE mal_id IN (${sql.join(
      ids.map((id) => sql`${id}`),
      sql`, `
    )})`
  )
  return new Set(
    result.rows.map((r) => Number((r as { mal_id: number }).mal_id))
  )
}

export const liveSink: KitsuSink = {
  saveMedia: (items) => mediaRepository.saveMedia(items, SOURCE),
  saveMangaMedia,
  fillMangaKitsuIds,
  existingIds,
}

/** Sink de `--dry`: lee la DB (ids existentes) pero no escribe nada. */
export const drySink: KitsuSink = {
  saveMedia: async () => 0,
  saveMangaMedia: async () => 0,
  fillMangaKitsuIds: async () => 0,
  existingIds,
}
