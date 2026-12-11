import { MusicBanError, type MusicClient } from './client.js'
import {
  type InsertReport,
  type MediaWriter,
  addReport,
  emptyInsertReport,
  insertFresh,
} from './media.js'
import { NoProxiesError } from './pool.js'
import {
  ITUNES_PRIORITY,
  ITUNES_SOURCE,
  ITUNES_STOREFRONTS,
  MUSICBRAINZ_PRIORITY,
  MUSICBRAINZ_SOURCE,
} from './providers.js'
import { decide } from './similarity.js'
import type { ProcessedSet } from './state.js'
import { FailureStreakError, MAX_FAILURE_STREAK } from './transient.js'

export interface MusicTarget {
  musicId: number
  title: string
  artists: string[]
}

export interface MusicReport {
  targets: number
  noArtist: number
  itunesAccepted: number
  musicbrainzAccepted: number
  ambiguous: number
  noMatch: number
  /** Transient errors that outlived every retry: left for a later run. */
  unavailable: number
  itunes: InsertReport
  musicbrainz: InsertReport
  /** Accepted pairs for human review: ambiguous and accepted scores. */
  samples: {
    musicId: number
    via: string
    title: string
    artist: string
    titleScore: number
    artistScore: number
  }[]
}

export interface MusicDeps {
  client: Pick<MusicClient, 'itunes' | 'musicbrainz' | 'caaFront'>
  writer: MediaWriter
  processed: ProcessedSet
  dry: boolean
  concurrency: number
  /** Cap of `samples` kept in the report. */
  sampleLimit?: number
  /** Consecutive failed targets that stop the run (default 200). */
  maxFailureStreak?: number
}

export const runMusic = async (
  targets: MusicTarget[],
  deps: MusicDeps
): Promise<MusicReport> => {
  const report: MusicReport = {
    targets: targets.length,
    noArtist: 0,
    itunesAccepted: 0,
    musicbrainzAccepted: 0,
    ambiguous: 0,
    noMatch: 0,
    unavailable: 0,
    itunes: emptyInsertReport(),
    musicbrainz: emptyInsertReport(),
    samples: [],
  }
  const sampleLimit = deps.sampleLimit ?? 25
  const queue = [...targets]
  let stopError: unknown
  let streak = 0
  const maxStreak = deps.maxFailureStreak ?? MAX_FAILURE_STREAK

  const store = async (
    target: MusicTarget,
    src: string,
    source: string,
    priority: number,
    into: InsertReport
  ) =>
    addReport(
      into,
      await insertFresh(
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
      )
    )

  const handle = async (target: MusicTarget) => {
    const artist = target.artists[0]
    if (!artist || target.title.trim().length < 2) {
      report.noArtist++
      return
    }
    const track = { title: target.title, artists: target.artists }
    let sawAmbiguous = false

    for (const country of ITUNES_STOREFRONTS) {
      const found = await deps.client.itunes(
        `${target.title} ${artist}`,
        country
      )
      const decision = decide(found, track)
      if (decision.kind === 'ambiguous') sawAmbiguous = true
      if (decision.kind !== 'accept') continue
      report.itunesAccepted++
      if (report.samples.length < sampleLimit)
        report.samples.push({
          musicId: target.musicId,
          via: `itunes-${country}`,
          title: decision.candidate.title,
          artist: decision.candidate.artist,
          titleScore: +decision.score.title.toFixed(2),
          artistScore: +decision.score.artist.toFixed(2),
        })
      await store(
        target,
        decision.candidate.artwork,
        ITUNES_SOURCE,
        ITUNES_PRIORITY,
        report.itunes
      )
      return
    }

    const recordings = await deps.client.musicbrainz(target.title, artist)
    const decision = decide(recordings, track)
    if (decision.kind === 'ambiguous') sawAmbiguous = true
    if (decision.kind === 'accept') {
      for (const releaseId of decision.candidate.releaseIds.slice(0, 3)) {
        const cover = await deps.client.caaFront(releaseId)
        if (!cover) continue
        report.musicbrainzAccepted++
        if (report.samples.length < sampleLimit)
          report.samples.push({
            musicId: target.musicId,
            via: 'musicbrainz',
            title: decision.candidate.title,
            artist: decision.candidate.artist,
            titleScore: +decision.score.title.toFixed(2),
            artistScore: +decision.score.artist.toFixed(2),
          })
        await store(
          target,
          cover,
          MUSICBRAINZ_SOURCE,
          MUSICBRAINZ_PRIORITY,
          report.musicbrainz
        )
        return
      }
    }
    if (sawAmbiguous) report.ambiguous++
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
        if (error instanceof MusicBanError || error instanceof NoProxiesError) {
          stopError = error
          return
        }
        report.unavailable++
        if (++streak >= maxStreak) {
          stopError = new FailureStreakError(streak, error)
          return
        }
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
