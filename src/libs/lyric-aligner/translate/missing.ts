/**
 * @module lyric-aligner/translate/missing
 * `lyrics:translate --missing`: scan stored cuts for absent or invalid
 * `es`/`en`, then repair them one Gemini request per cut through the shared
 * guard. The first `GeminiRateLimitError` (after its retries) stops the run:
 * more calls would only burn quota.
 */
import {
  GeminiRateLimitError,
  GeminiUnavailable,
} from '../asr/gemini-errors.js'
import type { Store } from '../db/store.js'
import type { SongTranslator } from './gemini-translate.js'
import { repairCut, repairNeed } from './repair.js'

export interface MissingOptions {
  store: Pick<Store, 'repairableCuts' | 'lyrics' | 'saveCutLines'>
  /** Required unless `dryRun`. */
  song: SongTranslator | null
  targets: string[]
  limit?: number
  dryRun: boolean
  log?: (message: string) => void
}

export interface MissingReport {
  scanned: number
  needing: number
  /** Cut keys that need repair (all of them, even past `--limit`). */
  cutKeys: string[]
  repaired: number
  stillMissing: number
  failed: number
  linesChanged: number
  /** Set when the run stopped early. */
  stoppedBy?: 'rate-limit' | 'unavailable'
  dryRun: boolean
}

/** Scan (and unless `dryRun`, repair) the cuts needing translation. */
export async function repairMissing(
  options: MissingOptions
): Promise<MissingReport> {
  const cuts = await options.store.repairableCuts()
  const needy = cuts.flatMap((cut) => {
    const need = repairNeed(cut.lines ?? [], options.targets)
    return need ? [{ cut, need }] : []
  })
  const report: MissingReport = {
    scanned: cuts.length,
    needing: needy.length,
    cutKeys: needy.map(({ cut }) => cut.cutKey),
    repaired: 0,
    stillMissing: 0,
    failed: 0,
    linesChanged: 0,
    dryRun: options.dryRun,
  }
  if (options.dryRun || !options.song) return report
  const batch = needy.slice(0, options.limit ?? needy.length)
  for (const { cut, need } of batch) {
    try {
      const title = (await options.store.lyrics(cut.musicId))?.title
      const { lines, changed } = await repairCut(
        cut.lines ?? [],
        need,
        options.song,
        { title }
      ) // prettier-ignore
      if (changed > 0) await options.store.saveCutLines(cut.id, lines)
      report.linesChanged += changed
      if (repairNeed(lines, options.targets)) report.stillMissing++
      else report.repaired++
    } catch (error) {
      if (error instanceof GeminiRateLimitError) report.stoppedBy = 'rate-limit'
      else if (error instanceof GeminiUnavailable)
        report.stoppedBy = 'unavailable'
      else report.failed++
      options.log?.(`${cut.cutKey}: ${(error as Error).message}`)
      if (report.stoppedBy) break
    }
  }
  return report
}
