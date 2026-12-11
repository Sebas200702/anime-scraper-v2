import { type SparqlClient, isTransientError } from './client.js'
import {
  type InsertReport,
  type MediaWriter,
  addReport,
  emptyInsertReport,
  insertFresh,
} from './media.js'
import {
  MAX_VALUES_PER_QUERY,
  type WikidataKind,
  buildQuery,
  chunk,
  parseBindings,
  toMediaItems,
} from './sparql.js'
import { WIKIDATA_SOURCE } from './sparql.js'
import type { ProcessedSet } from './state.js'

export interface StaffIds {
  qid: string
  anilistIds: number[]
  tmdbIds: number[]
}

export interface IdsReport {
  generatedAt: string
  /** MAL people id -> external ids (report only; nothing is written to the DB). */
  staff: Record<string, StaffIds>
}

/** Smallest chunk a failing query is split down to. */
export const MIN_SPLIT_IDS = 50

export interface KindReport extends InsertReport {
  targets: number
  /** Chunks that still failed after retries and splitting (skipped). */
  failedChunks: number
  matched: number
  withImage: number
}

export interface WikidataReport {
  kinds: Partial<Record<WikidataKind, KindReport>>
  idsFound: number
}

export interface WikidataDeps {
  client: Pick<SparqlClient, 'query'>
  writer: MediaWriter
  processed: ProcessedSet
  dry: boolean
  ids: IdsReport
  log?: (line: string) => void
}

export const runWikidata = async (
  targets: Partial<Record<WikidataKind, number[]>>,
  deps: WikidataDeps
): Promise<WikidataReport> => {
  const log = deps.log ?? (() => {})
  const report: WikidataReport = { kinds: {}, idsFound: 0 }

  for (const kind of ['staff', 'anime', 'producer'] as const) {
    const ids = targets[kind] ?? []
    if (ids.length === 0) continue
    const kindReport: KindReport = {
      ...emptyInsertReport(),
      targets: ids.length,
      failedChunks: 0,
      matched: 0,
      withImage: 0,
    }
    const total = emptyInsertReport()

    const handle = async (part: number[]): Promise<void> => {
      let json: Awaited<ReturnType<WikidataDeps['client']['query']>>
      try {
        json = await deps.client.query(buildQuery(kind, part))
      } catch (error) {
        if (!isTransientError(error)) throw error
        if (part.length > MIN_SPLIT_IDS * 2 - 1) {
          const mid = Math.ceil(part.length / 2)
          log(`${kind}: ${part.length} ids failed, splitting`)
          await handle(part.slice(0, mid))
          await handle(part.slice(mid))
          return
        }
        kindReport.failedChunks++
        log(`${kind}: skipped chunk of ${part.length} ids (${String(error)})`)
        return
      }
      const entries = parseBindings(json, new Set(part))
      kindReport.matched += entries.size
      kindReport.withImage += [...entries.values()].filter(
        (e) => e.images.length > 0
      ).length

      if (kind === 'staff') {
        for (const entry of entries.values()) {
          if (entry.anilistIds.length === 0 && entry.tmdbIds.length === 0)
            continue
          deps.ids.staff[String(entry.malId)] = {
            qid: entry.qid,
            anilistIds: entry.anilistIds,
            tmdbIds: entry.tmdbIds,
          }
          report.idsFound++
        }
      }

      addReport(
        total,
        await insertFresh(
          toMediaItems(kind, entries.values()),
          WIKIDATA_SOURCE,
          deps.writer,
          deps.dry
        )
      )
      if (!deps.dry) {
        for (const id of part) deps.processed.add(`${kind}:${id}`)
        await deps.processed.save()
      }
      log(`${kind}: ${part.length} ids -> ${entries.size} on Wikidata`)
    }

    for (const part of chunk(ids, MAX_VALUES_PER_QUERY)) await handle(part)
    Object.assign(kindReport, total)
    report.kinds[kind] = kindReport
  }
  return report
}
