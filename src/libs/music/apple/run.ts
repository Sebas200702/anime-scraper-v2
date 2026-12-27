/** Fills album, duration and date of songs with an Apple id, fill-only. */
import {
  type MusicMetaProcessorResult,
  processMusicMeta,
} from '../../../processors/musicMeta.js'
import {
  type AppleGet,
  type AppleTrack,
  appleCountry,
  lookupTracks,
} from './lookup.js'

/** A song Apple did not return is not asked again for this long. */
const MISS_TTL_MS = 180 * 86_400_000

export interface AppleTarget {
  musicId: number
  title: string | null
  appleId: string
  url: string | null
  album: string | null
  duration: number | null
  releaseDate: string | null
}

export interface AppleDeps {
  targets: () => Promise<AppleTarget[]>
  save: (rows: MusicMetaProcessorResult[]) => Promise<unknown>
  get: AppleGet
  /** Dated misses, `musicId -> ISO date`. */
  marks: {
    get: () => Promise<Record<string, string>>
    set: (marks: Record<string, string>) => Promise<void>
  }
  now?: () => Date
}

const resultOf = (target: AppleTarget, track: AppleTrack) =>
  processMusicMeta(
    { musicId: target.musicId, spotify: null, itunes: track },
    undefined as never
  )

export const runApple = async (
  deps: AppleDeps,
  options: { dry: boolean; limit?: number; skip?: number[] }
) => {
  const now = deps.now?.() ?? new Date()
  const marks = { ...(await deps.marks.get()) }
  const every = await deps.targets()
  // Songs whose link is known to point to another track.
  const all = every.filter((t) => !options.skip?.includes(t.musicId))
  const open = all.filter((t) => {
    const mark = marks[t.musicId]
    return !mark || now.getTime() - Date.parse(mark) >= MISS_TTL_MS
  })
  const targets = open.slice(0, options.limit)
  const tracks = await lookupTracks(
    targets.map((t) => ({ appleId: t.appleId, country: appleCountry(t.url) })),
    deps.get
  )

  const report = {
    asked: targets.length,
    found: 0,
    missing: 0,
    recentMisses: all.length - open.length,
    skipped: every.length - all.length,
    filled: { album: 0, duration: 0, releaseDate: 0 },
  }
  const rows: MusicMetaProcessorResult[] = []
  const matches = []
  for (const target of targets) {
    const track = tracks.get(target.appleId)
    if (!track) {
      report.missing++
      marks[target.musicId] = now.toISOString()
      continue
    }
    report.found++
    const row = resultOf(target, track)
    rows.push(row)
    if (target.album === null && row.album !== null) report.filled.album++
    if (target.duration === null && row.durationSeconds !== null)
      report.filled.duration++
    if (target.releaseDate === null && row.releaseDate !== null)
      report.filled.releaseDate++
    matches.push({
      musicId: target.musicId,
      appleId: target.appleId,
      title: target.title,
      appleTitle: track.title,
      appleArtist: track.artist,
      album: row.album,
      releaseDate: row.releaseDate,
    })
  }

  if (!options.dry) {
    await deps.save(rows)
    await deps.marks.set(marks)
  }
  return { report, matches }
}
