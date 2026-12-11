import { MEDIA_SOURCE_PRIORITY } from '../../../config/sources.js'
import { isProviderPlaceholderUrl } from '../../../shared/imagePlaceholders.js'
import type { NewMedia } from '../../../types/index.js'

export const ANILIST_SOURCE = 'anilist'

export interface InsertReport {
  found: number
  placeholderSkipped: number
  alreadyStored: number
  wouldInsert: number
  inserted: number
}

export const emptyReport = (): InsertReport => ({
  found: 0,
  placeholderSkipped: 0,
  alreadyStored: 0,
  wouldInsert: 0,
  inserted: 0,
})

export const addReports = (a: InsertReport, b: InsertReport): InsertReport => ({
  found: a.found + b.found,
  placeholderSkipped: a.placeholderSkipped + b.placeholderSkipped,
  alreadyStored: a.alreadyStored + b.alreadyStored,
  wouldInsert: a.wouldInsert + b.wouldInsert,
  inserted: a.inserted + b.inserted,
})

export interface InsertDeps {
  /** Keys `entityId|mediaType|src` already stored for these rows. */
  loadStored: (items: NewMedia[]) => Promise<Set<string>>
  saveMedia: (items: NewMedia[], source: string) => Promise<number>
}

const defaultDeps = (): InsertDeps => ({
  loadStored: async (items) =>
    (await import('./storedKeys.js')).loadStoredKeys(items),
  saveMedia: async (items, source) =>
    (await import('../../../repositories/media.js')).mediaRepository.saveMedia(
      items,
      source
    ),
})

/**
 * Inserts character/staff images only through `saveMedia` (S1 detector inside)
 * and only rows whose exact src is not stored yet: nothing is overwritten.
 * `--dry` stops after the counts.
 */
export const insertImages = async (
  items: NewMedia[],
  { dry }: { dry: boolean },
  deps: InsertDeps = defaultDeps()
): Promise<InsertReport> => {
  const report = { ...emptyReport(), found: items.length }
  const real = items.filter((item) => !isProviderPlaceholderUrl(item.src))
  report.placeholderSkipped = items.length - real.length
  if (real.length === 0) return report

  const stored = await deps.loadStored(real)
  const fresh = real.filter(
    (i) => !stored.has(`${i.entityId}|${i.mediaType}|${i.src}`)
  )
  report.alreadyStored = real.length - fresh.length
  report.wouldInsert = fresh.length
  if (dry || fresh.length === 0) return report

  report.inserted = await deps.saveMedia(fresh, ANILIST_SOURCE)
  return report
}

export interface MangaRow {
  mangaId: number
  mediaType: 'cover' | 'banner'
  src: string
}

/** `saveMedia` has no manga table, so manga rows get the same S1 filter here. */
export const buildMangaRows = (
  items: { mangaId: number; cover: string | null; banner: string | null }[]
): { rows: MangaRow[]; placeholderSkipped: number; found: number } => {
  const rows: MangaRow[] = []
  let found = 0
  let placeholderSkipped = 0
  for (const { mangaId, cover, banner } of items) {
    for (const [mediaType, src] of [
      ['cover', cover],
      ['banner', banner],
    ] as const) {
      if (!src) continue
      found++
      if (isProviderPlaceholderUrl(src)) placeholderSkipped++
      else rows.push({ mangaId, mediaType, src })
    }
  }
  return { rows, placeholderSkipped, found }
}

export const MANGA_PRIORITY = MEDIA_SOURCE_PRIORITY[ANILIST_SOURCE] ?? 100
