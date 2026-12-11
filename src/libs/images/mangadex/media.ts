import { isProviderPlaceholderUrl } from '../../../shared/imagePlaceholders.js'
import { MANGADEX_PRIORITY, MANGADEX_SOURCE } from './parse.js'

/**
 * `saveMedia` has no `manga` router (its entity map stops at anime/character/
 * staff/producer/episode/music), so manga rows go through this writer, which
 * applies the same S1 placeholder detector and the same never-overwrite rule.
 */
export interface MangaMediaRow {
  mangaId: number
  mediaType: 'cover'
  src: string
  source: string
  priority: number
}

export interface MangaMediaWriter {
  /** `${mangaId}|${normalizeSrc(src)}` of the offered rows that already exist. */
  existingKeys(rows: MangaMediaRow[]): Promise<Set<string>>
  insert(rows: MangaMediaRow[]): Promise<number>
}

/** Same URL ignoring query string / fragment. */
export const normalizeSrc = (src: string): string => src.split(/[?#]/)[0] ?? src

export const toRows = (mangaId: number, urls: string[]): MangaMediaRow[] =>
  urls.map((src) => ({
    mangaId,
    mediaType: 'cover' as const,
    src,
    source: MANGADEX_SOURCE,
    priority: MANGADEX_PRIORITY,
  }))

export interface MangaInsertReport {
  offered: number
  skippedPlaceholder: number
  skippedExisting: number
  inserted: number
}

export const insertMangaFresh = async (
  rows: MangaMediaRow[],
  writer: MangaMediaWriter,
  dry: boolean
): Promise<MangaInsertReport> => {
  const real = rows.filter((r) => !isProviderPlaceholderUrl(r.src))
  const report: MangaInsertReport = {
    offered: rows.length,
    skippedPlaceholder: rows.length - real.length,
    skippedExisting: 0,
    inserted: 0,
  }
  if (real.length === 0) return report
  const existing = await writer.existingKeys(real)
  const fresh = real.filter(
    (r) => !existing.has(`${r.mangaId}|${normalizeSrc(r.src)}`)
  )
  report.skippedExisting = real.length - fresh.length
  if (fresh.length === 0) return report
  report.inserted = dry ? fresh.length : await writer.insert(fresh)
  return report
}

export const createDbMangaWriter = async (): Promise<MangaMediaWriter> => {
  const { inArray } = await import('drizzle-orm')
  const { db } = await import('../../db.js')
  const { mangaMedia } = await import('../../../schemas/media.js')
  return {
    async existingKeys(rows) {
      const found = await db
        .select({ id: mangaMedia.mangaId, src: mangaMedia.src })
        .from(mangaMedia)
        .where(
          inArray(mangaMedia.mangaId, [...new Set(rows.map((r) => r.mangaId))])
        )
      return new Set(found.map((r) => `${r.id}|${normalizeSrc(r.src)}`))
    },
    async insert(rows) {
      const inserted = await db
        .insert(mangaMedia)
        .values(
          rows.map((r) => ({
            mangaId: r.mangaId,
            mediaType: r.mediaType,
            src: r.src,
            source: r.source,
            priority: r.priority,
          }))
        )
        .onConflictDoNothing()
        .returning({ id: mangaMedia.id })
      return inserted.length
    },
  }
}
