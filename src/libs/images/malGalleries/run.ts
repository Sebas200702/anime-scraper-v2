import type { GalleryFetch } from './client.js'
import type { GalleryKind } from './constants.js'
import type { InsertResult } from './insert.js'
import { parseGalleryImages } from './parse.js'

export interface RunDeps {
  concurrency: number
  dry: boolean
  fetchPage: (kind: GalleryKind, id: number) => Promise<GalleryFetch>
  insert: (
    kind: GalleryKind,
    id: number,
    images: string[],
    dry: boolean
  ) => Promise<InsertResult>
  /** Checked before each target: stop on ban / exhausted pool. */
  shouldAbort: () => boolean
  onProgress?: (stats: KindStats) => void
}

export interface KindStats {
  kind: GalleryKind
  targets: number
  /** Pages obtained from the network. */
  pagesFetched: number
  cacheHits: number
  notFound: number
  notFoundIds: number[]
  failed: number
  imagesFound: number
  /** Images missing from the entity (what a real run would insert). */
  wouldInsert: number
  inserted: number
  placeholderSkipped: number
  aborted: boolean
}

const emptyStats = (kind: GalleryKind, targets: number): KindStats => ({
  kind,
  targets,
  pagesFetched: 0,
  cacheHits: 0,
  notFound: 0,
  notFoundIds: [],
  failed: 0,
  imagesFound: 0,
  wouldInsert: 0,
  inserted: 0,
  placeholderSkipped: 0,
  aborted: false,
})

const processTarget = async (
  kind: GalleryKind,
  id: number,
  deps: RunDeps,
  stats: KindStats
): Promise<void> => {
  const page = await deps.fetchPage(kind, id)
  if (page.status === 'failed') {
    stats.failed++
    return
  }
  if (page.status === 'not_found') {
    stats.notFound++
    stats.notFoundIds.push(id)
    if (page.cached) stats.cacheHits++
    else stats.pagesFetched++
    return
  }
  if (page.cached) stats.cacheHits++
  else stats.pagesFetched++

  const { images, skippedPlaceholders } = parseGalleryImages(page.html)
  stats.placeholderSkipped += skippedPlaceholders
  stats.imagesFound += images.length
  const result = await deps.insert(kind, id, images, deps.dry)
  stats.wouldInsert += result.fresh
  stats.inserted += result.inserted
}

/** Visits `ids` with `concurrency` workers and tallies what happened. */
export const runKind = async (
  kind: GalleryKind,
  ids: number[],
  deps: RunDeps
): Promise<KindStats> => {
  const stats = emptyStats(kind, ids.length)
  let next = 0

  const worker = async () => {
    while (next < ids.length) {
      if (deps.shouldAbort()) {
        stats.aborted = true
        return
      }
      const id = ids[next++] as number
      try {
        await processTarget(kind, id, deps, stats)
      } catch (error) {
        stats.failed++
        console.warn(
          `mal-galleries ${kind} ${id}: ${error instanceof Error ? error.message : error}`
        )
      }
      if ((stats.pagesFetched + stats.cacheHits + stats.failed) % 200 === 0)
        deps.onProgress?.(stats)
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(deps.concurrency, ids.length) }, worker)
  )
  return stats
}
