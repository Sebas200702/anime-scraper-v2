import { isProviderPlaceholderUrl } from '../../../shared/imagePlaceholders.js'
import type { NewMedia } from '../../../types/index.js'

export interface MediaWriter {
  /** Keys (`mediaKey`) of the offered rows that already exist in the DB. */
  existingKeys(items: NewMedia[]): Promise<Set<string>>
  /** Must be `mediaRepository.saveMedia` (S1 detector applies there too). */
  save(items: NewMedia[], source: string): Promise<number>
}

export interface InsertReport {
  offered: number
  skippedPlaceholder: number
  skippedExisting: number
  inserted: number
}

export const emptyInsertReport = (): InsertReport => ({
  offered: 0,
  skippedPlaceholder: 0,
  skippedExisting: 0,
  inserted: 0,
})

/** Same URL ignoring query string / fragment (e.g. `?width=600`). */
export const normalizeSrc = (src: string): string => src.split(/[?#]/)[0] ?? src

/**
 * An entity "already has" an image when any of its rows (any media type) has
 * the same normalized URL: re-sending it would make `saveMedia`'s reconcile
 * step relabel that row's source/priority.
 */
export const mediaKey = (item: NewMedia): string =>
  `${item.entityType}|${item.entityId}|${normalizeSrc(item.src)}`

/**
 * Inserts only rows that are new: placeholders are dropped (S1), rows already
 * stored are skipped BEFORE `saveMedia` so its source/priority reconcile step
 * can never rewrite a row another source owns. `dry` counts without writing.
 */
export const insertFresh = async (
  items: NewMedia[],
  source: string,
  writer: MediaWriter,
  dry: boolean
): Promise<InsertReport> => {
  const report = emptyInsertReport()
  report.offered = items.length
  const real = items.filter((item) => !isProviderPlaceholderUrl(item.src))
  report.skippedPlaceholder = items.length - real.length
  if (real.length === 0) return report

  const existing = await writer.existingKeys(real)
  const fresh = real.filter((item) => !existing.has(mediaKey(item)))
  report.skippedExisting = real.length - fresh.length
  if (fresh.length === 0) return report

  report.inserted = dry ? fresh.length : await writer.save(fresh, source)
  return report
}

export const addReport = (into: InsertReport, from: InsertReport): void => {
  into.offered += from.offered
  into.skippedPlaceholder += from.skippedPlaceholder
  into.skippedExisting += from.skippedExisting
  into.inserted += from.inserted
}
