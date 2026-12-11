import type { InsertReport } from './writeImages.js'

export interface RunContext {
  dry: boolean
  limit?: number
  concurrency: number
  /** Include characters that already have an AniList poster. */
  includeStored: boolean
  /** Folder for report files (ambiguous staff). */
  reportDir: string
  progress: (label: string, done: number, total: number) => void
}

export interface RunSummary {
  entity: string
  scanned: number
  notFound: number
  failedBatches: number
  aborted: boolean
  report: InsertReport
  /** Extra per-entity counters (staff mapping, manga banners...). */
  extra?: Record<string, number>
}
