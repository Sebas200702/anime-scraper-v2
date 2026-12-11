import {
  type InsertReport,
  type MediaWriter,
  addReport,
  emptyInsertReport,
  insertFresh,
} from '../music/media.js'
import { NoProxiesError } from '../music/pool.js'
import { decide } from '../music/similarity.js'
import type { ProcessedSet } from '../music/state.js'
import { FailureStreakError, MAX_FAILURE_STREAK } from '../music/transient.js'
import type { DeezerClient } from './client.js'
import {
  DEEZER_PRIORITY,
  DEEZER_SOURCE,
  SPOTIFY_PRIORITY,
  SPOTIFY_SOURCE,
  type SearchMode,
  nameVariants,
  primaryName,
  titleVariants,
} from './providers.js'

export interface DeezerTarget {
  musicId: number
  title: string
  artists: string[]
  spotifyUrl?: string
}

export interface DeezerReport {
  targets: number
  matched: number
  spotifyMatched: number
  noMatch: number
  ambiguous: number
  /** Transient errors that outlived every retry: left for a later run. */
  failed: number
  deezer: InsertReport
  spotify: InsertReport
}

export interface DeezerDeps {
  client: Pick<DeezerClient, 'search' | 'oembed'>
  writer: MediaWriter
  processed: ProcessedSet
  dry: boolean
  concurrency: number
  maxFailureStreak?: number
  /** Called every `progressEvery` handled tracks. */
  onProgress?: (done: number, report: DeezerReport) => void
  progressEvery?: number
}

export const runDeezer = async (
  targets: DeezerTarget[],
  deps: DeezerDeps
): Promise<DeezerReport> => {
  const report: DeezerReport = {
    targets: targets.length,
    matched: 0,
    spotifyMatched: 0,
    noMatch: 0,
    ambiguous: 0,
    failed: 0,
    deezer: emptyInsertReport(),
    spotify: emptyInsertReport(),
  }
  const queue = [...targets]
  const maxStreak = deps.maxFailureStreak ?? MAX_FAILURE_STREAK
  const every = deps.progressEvery ?? 500
  let stopError: unknown
  let streak = 0
  let done = 0

  const store = (
    target: DeezerTarget,
    src: string,
    source: string,
    priority: number,
    into: InsertReport
  ) =>
    insertFresh(
      [
        {
          entityType: 'music',
          entityId: target.musicId,
          mediaType: 'cover',
          src,
          size: null,
          source,
          priority,
        },
      ],
      source,
      deps.writer,
      deps.dry
    ).then((r) => addReport(into, r))

  /** Returns the cover of the accepted candidate, or undefined. */
  const searchDeezer = async (
    target: DeezerTarget,
    flags: { amb: boolean }
  ) => {
    const artists = [...new Set(target.artists.flatMap(nameVariants))]
    const track = { title: target.title, artists }
    const artist = primaryName(target.artists[0] ?? '') || undefined
    const variants = titleVariants(target.title)
    const attempts: { title: string; artist?: string; mode?: SearchMode }[] = []
    if (artist) {
      for (const title of variants) attempts.push({ title, artist })
      for (const title of variants)
        attempts.push({ title, artist, mode: 'plain' })
    }
    // Retry without the artist filter: Deezer's artist spelling often differs.
    for (const title of variants) attempts.push({ title })
    for (const attempt of attempts) {
      const found = await deps.client.search(
        attempt.title,
        attempt.artist,
        attempt.mode
      )
      const decision = decide(found, track)
      if (decision.kind === 'accept') return decision.candidate.cover
      if (decision.kind === 'ambiguous') flags.amb = true
    }
    return undefined
  }

  const handle = async (target: DeezerTarget) => {
    const flags = { amb: false }
    if (target.title.trim().length >= 2 && target.artists.length > 0) {
      const cover = await searchDeezer(target, flags)
      if (cover) {
        report.matched++
        await store(
          target,
          cover,
          DEEZER_SOURCE,
          DEEZER_PRIORITY,
          report.deezer
        )
        return
      }
    }
    if (target.spotifyUrl) {
      const cover = await deps.client.oembed(target.spotifyUrl)
      if (cover) {
        report.spotifyMatched++
        await store(
          target,
          cover,
          SPOTIFY_SOURCE,
          SPOTIFY_PRIORITY,
          report.spotify
        )
        return
      }
    }
    if (flags.amb) report.ambiguous++
    else report.noMatch++
  }

  const worker = async () => {
    for (;;) {
      const target = queue.shift()
      if (!target || stopError) return
      try {
        await handle(target)
        if (!deps.dry) deps.processed.add(String(target.musicId))
        streak = 0
      } catch (error) {
        if (error instanceof NoProxiesError) {
          stopError = error
          return
        }
        report.failed++
        if (++streak >= maxStreak) {
          stopError = new FailureStreakError(streak, error)
          return
        }
      }
      if (++done % every === 0) {
        if (!deps.dry) await deps.processed.save()
        deps.onProgress?.(done, report)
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
