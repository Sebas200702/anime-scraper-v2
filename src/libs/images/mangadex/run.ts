import type { MangadexClient } from './client.js'
import {
  type MangaInsertReport,
  type MangaMediaWriter,
  insertMangaFresh,
  toRows,
} from './media.js'
import { selectCovers } from './parse.js'
import type { ProcessedSet } from './state.js'

export interface MangaTarget {
  malId: number
  titles: string[]
}

export interface MangadexReport extends MangaInsertReport {
  targets: number
  verified: number
  noMatch: number
  ambiguous: number
  noCover: number
}

export interface MangadexDeps {
  client: Pick<MangadexClient, 'findManga' | 'volumeCovers'>
  writer: MangaMediaWriter
  processed: ProcessedSet
  dry: boolean
  concurrency: number
}

export const runMangadex = async (
  targets: MangaTarget[],
  deps: MangadexDeps
): Promise<MangadexReport> => {
  const report: MangadexReport = {
    targets: targets.length,
    verified: 0,
    noMatch: 0,
    ambiguous: 0,
    noCover: 0,
    offered: 0,
    skippedPlaceholder: 0,
    skippedExisting: 0,
    inserted: 0,
  }
  const queue = [...targets]
  let stopError: unknown

  const worker = async () => {
    for (;;) {
      const target = queue.shift()
      if (!target || stopError) return
      try {
        const outcome = await deps.client.findManga(target.malId, target.titles)
        if (outcome.kind === 'none') report.noMatch++
        else if (outcome.kind === 'ambiguous') report.ambiguous++
        else {
          report.verified++
          const { mangaId, mainCover } = outcome.manga
          const volumes = await deps.client.volumeCovers(mangaId)
          const urls = selectCovers(mangaId, mainCover, volumes)
          if (urls.length === 0) report.noCover++
          const r = await insertMangaFresh(
            toRows(target.malId, urls),
            deps.writer,
            deps.dry
          )
          report.offered += r.offered
          report.skippedPlaceholder += r.skippedPlaceholder
          report.skippedExisting += r.skippedExisting
          report.inserted += r.inserted
        }
        if (!deps.dry) deps.processed.add(String(target.malId))
      } catch (error) {
        stopError = error
        return
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.max(1, deps.concurrency) }, worker)
  )
  if (!deps.dry) await deps.processed.save()
  if (stopError) throw Object.assign(stopError as Error, { report })
  return report
}
