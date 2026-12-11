import { inArray } from 'drizzle-orm'
import {
  characterMedia,
  mangaMedia,
  staffMedia,
} from '../../../schemas/media.js'
import type { NewMedia } from '../../../types/index.js'
import { db } from '../../db.js'
import type { MangaRow } from './writeImages.js'

/** Stored `entityId|mediaType|src` keys for character/staff rows. */
export const loadStoredKeys = async (
  items: NewMedia[]
): Promise<Set<string>> => {
  const ids = [...new Set(items.map((i) => i.entityId))]
  const out = new Set<string>()
  if (ids.length === 0) return out
  if (items[0]?.entityType === 'staff') {
    const rows = await db
      .select({
        id: staffMedia.staffId,
        t: staffMedia.mediaType,
        s: staffMedia.src,
      })
      .from(staffMedia)
      .where(inArray(staffMedia.staffId, ids))
    for (const r of rows) out.add(`${r.id}|${r.t}|${r.s}`)
    return out
  }
  const rows = await db
    .select({
      id: characterMedia.characterId,
      t: characterMedia.mediaType,
      s: characterMedia.src,
    })
    .from(characterMedia)
    .where(inArray(characterMedia.characterId, ids))
  for (const r of rows) out.add(`${r.id}|${r.t}|${r.s}`)
  return out
}

export const loadStoredMangaKeys = async (
  rows: MangaRow[]
): Promise<Set<string>> => {
  const ids = [...new Set(rows.map((r) => r.mangaId))]
  const out = new Set<string>()
  if (ids.length === 0) return out
  const stored = await db
    .select({
      id: mangaMedia.mangaId,
      t: mangaMedia.mediaType,
      s: mangaMedia.src,
    })
    .from(mangaMedia)
    .where(inArray(mangaMedia.mangaId, ids))
  for (const r of stored) out.add(`${r.id}|${r.t}|${r.s}`)
  return out
}

export const insertMangaMedia = async (
  rows: MangaRow[],
  priority: number
): Promise<number> => {
  if (rows.length === 0) return 0
  const inserted = await db
    .insert(mangaMedia)
    .values(
      rows.map((r) => ({
        mangaId: r.mangaId,
        mediaType: r.mediaType,
        src: r.src,
        source: 'anilist',
        priority,
      }))
    )
    .onConflictDoNothing()
    .returning({ id: mangaMedia.id })
  return inserted.length
}
