import { mkdir, writeFile } from 'node:fs/promises'
import type { AnimeThemesClient } from './client.js'
import type { BackfillWriter } from './db.js'
import { matchAnime } from './match.js'
import { CACHE_DIR, type ProcessedSet } from './store.js'
import type { ParsedAnime, TrackRow } from './types.js'

export interface BackfillReport {
  animeQueried: number
  animeFound: number
  animeNotFound: number
  themesFound: number
  tracksMatched: number
  tracksNewlyPlayable: number
  alreadyPlayable: number
  unmatchedThemes: number
  unmatchedTracks: number
  ambiguous: number
  conflicts: number
  /** Matched, not conflicting, yet nothing to insert (its video id is already bound to another version). */
  matchedNoInsert: number
  versionsInserted: number
  resolutionsInserted: number
  failedBatches: number
  failedAnime: number
}

export const emptyReport = (): BackfillReport => ({
  animeQueried: 0,
  animeFound: 0,
  animeNotFound: 0,
  themesFound: 0,
  tracksMatched: 0,
  tracksNewlyPlayable: 0,
  alreadyPlayable: 0,
  unmatchedThemes: 0,
  unmatchedTracks: 0,
  ambiguous: 0,
  conflicts: 0,
  matchedNoInsert: 0,
  versionsInserted: 0,
  resolutionsInserted: 0,
  failedBatches: 0,
  failedAnime: 0,
})

export interface RunDeps {
  client: Pick<AnimeThemesClient, 'get'>
  writer: BackfillWriter
  tracksByAnime: Map<number, TrackRow[]>
  processed: ProcessedSet
  dry: boolean
  concurrency: number
  batchSize: number
  /** Ignore the processed set (reprocess anime already done). */
  force?: boolean
  /** Consecutive failed batches that stop the run. */
  maxFailureStreak?: number
  log?: (line: string) => void
  reportFile?: string | null
}

export class FailureStreakError extends Error {
  constructor(
    streak: number,
    readonly report: BackfillReport
  ) {
    super(
      `${streak} batches failed in a row (AnimeThemes down or banning); stopping`
    )
    this.name = 'FailureStreakError'
  }
}

interface Leftovers {
  unmatchedThemes: unknown[]
  ambiguous: unknown[]
  unmatchedTracks: unknown[]
}

const processAnime = async (
  animeId: number,
  anime: ParsedAnime,
  deps: RunDeps,
  report: BackfillReport,
  left: Leftovers
) => {
  const tracks = deps.tracksByAnime.get(animeId) ?? []
  const result = matchAnime(tracks, anime.themes)
  report.animeFound++
  report.themesFound += anime.themes.length
  report.tracksMatched += result.matches.length
  report.alreadyPlayable += result.alreadyPlayable
  report.unmatchedThemes += result.unmatchedThemes.length
  report.unmatchedTracks += result.unmatchedTracks.length
  report.ambiguous += result.ambiguous.length
  for (const t of result.unmatchedThemes) {
    left.unmatchedThemes.push({
      animeId,
      slug: anime.slug,
      themeId: t.id,
      type: t.type,
      title: t.title,
    })
  }
  for (const a of result.ambiguous) {
    left.ambiguous.push({
      animeId,
      themeId: a.theme.id,
      title: a.theme.title,
      trackIds: a.trackIds,
    })
  }
  for (const t of result.unmatchedTracks) {
    left.unmatchedTracks.push({
      animeId,
      trackId: t.id,
      type: t.type,
      title: t.title,
    })
  }
  if (result.matches.length === 0) return
  const plan = await deps.writer.plan(result.matches)
  report.conflicts += plan.conflicts.length
  report.tracksNewlyPlayable += plan.tracks.length
  report.matchedNoInsert += Math.max(
    result.matches.length - plan.tracks.length - plan.conflicts.length,
    0
  )
  if (deps.dry) return
  const written = await deps.writer.write(plan)
  report.versionsInserted += written.versions
  report.resolutionsInserted += written.resolutions
}

export const runBackfill = async (
  animeIds: number[],
  deps: RunDeps
): Promise<BackfillReport> => {
  const report = emptyReport()
  const left: Leftovers = {
    unmatchedThemes: [],
    ambiguous: [],
    unmatchedTracks: [],
  }
  const todo = animeIds.filter((id) => deps.force || !deps.processed.has(id))
  report.animeQueried = todo.length
  const batches: number[][] = []
  for (let i = 0; i < todo.length; i += deps.batchSize) {
    batches.push(todo.slice(i, i + deps.batchSize))
  }
  const maxStreak = deps.maxFailureStreak ?? 10
  let streak = 0
  let stopped = false

  const worker = async () => {
    for (;;) {
      const batch = batches.shift()
      if (!batch || stopped) return
      let anime: Map<number, ParsedAnime | null>
      try {
        anime = await deps.client.get(batch)
        streak = 0
      } catch (error) {
        report.failedBatches++
        streak++
        deps.log?.(
          `batch failed: ${error instanceof Error ? error.message : error}`
        )
        if (streak >= maxStreak) stopped = true
        continue
      }
      for (const id of batch) {
        const found = anime.get(id) ?? null
        if (!found) {
          report.animeNotFound++
          if (!deps.dry) deps.processed.add(id)
          continue
        }
        try {
          await processAnime(id, found, deps, report, left)
          if (!deps.dry) deps.processed.add(id)
        } catch (error) {
          report.failedAnime++
          deps.log?.(
            `anime ${id} failed: ${error instanceof Error ? error.message : error}`
          )
        }
      }
      deps.log?.(`progress: ${JSON.stringify(report)}`)
    }
  }
  await Promise.all(
    Array.from({ length: Math.max(deps.concurrency, 1) }, worker)
  )
  if (!deps.dry) await deps.processed.save()
  const reportFile =
    deps.reportFile === undefined ? `${CACHE_DIR}/report.json` : deps.reportFile
  if (reportFile) {
    await mkdir(CACHE_DIR, { recursive: true })
    await writeFile(reportFile, JSON.stringify({ report, ...left }, null, 1))
  }
  if (stopped) throw new FailureStreakError(maxStreak, report)
  return report
}
