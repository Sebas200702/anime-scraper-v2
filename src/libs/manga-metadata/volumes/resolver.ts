import { endLimit, startLimit, toSizes, toSpans } from './spans.js'
import type { PlacedChapter, Range, VolumeSizes } from './types.js'

/** Length a volume may reach before its two ends look like a mislabel. */
const PLAUSIBLE_VOLUME_SIZE = 12

/** A run of whole volumes whose inner limits are unknown. */
interface Gap {
  from: PlacedChapter
  to: PlacedChapter
  /** Where the first volume starts. */
  start: Range
  /** Where the volume after the last one starts. */
  end: Range
  sizes: VolumeSizes
}

/** Volumes such as `29.5` cannot be counted one by one. */
const isWholeStep = (from: PlacedChapter, to: PlacedChapter): boolean =>
  Number.isInteger(from.volume) && Number.isInteger(to.volume)

/** Where `volume` can start, given the sizes on both sides of it. */
const startRange = (
  { from, to, start, end, sizes }: Gap,
  volume: number
): Range => {
  const before = volume - from.volume
  const after = to.volume + 1 - volume
  const earliest = Math.max(
    start[0] + before * sizes.min,
    end[0] - after * sizes.max
  )
  const latest = Math.min(
    start[1] + before * sizes.max,
    end[1] - after * sizes.min
  )
  return before === 0 || after === 0
    ? [earliest, latest]
    : [Math.max(earliest, from.number + 1), Math.min(latest, to.number)]
}

/** The only volume `chapter` can belong to, or `null` when several fit. */
const placeInGap = (gap: Gap, chapter: number): number | null => {
  let only: number | null = null
  for (let volume = gap.from.volume; volume <= gap.to.volume; volume += 1) {
    const [earliest, latest] = startRange(gap, volume)
    const [earliestNext, latestNext] = startRange(gap, volume + 1)
    const fits = earliest <= latest && earliestNext <= latestNext
    if (!fits) return null
    if (chapter < earliest || chapter >= latestNext) continue
    if (only !== null) return null
    only = volume
  }
  return only
}

/** Whether every whole chapter of the gap has a single possible volume. */
const isFillable = (gap: Gap): boolean => {
  for (let n = gap.from.number + 1; n < gap.to.number; n += 1) {
    if (placeInGap(gap, n) === null) return false
  }
  return true
}

/**
 * Places chapters no source gives a volume for, only on evidence.
 *
 * @remarks
 * - A special (`53.6`) goes with its whole chapter (`53`).
 * - A gap with the same volume on both sides is that volume.
 * - A gap between two volumes is filled from the sizes of the work's own
 *   complete volumes, and only where every split they allow agrees. Volumes
 *   inside it need the whole gap filled: a few loose ones would cut the list
 *   into more blocks than the gap itself.
 * - Chapters after the last known volume stay unplaced, as does any work
 *   without volumes.
 *
 * @param placed - Chapters with a volume, both ascending (`keepVolumeOrder`)
 * @returns Volume of any chapter number, or `null` when nothing supports one
 */
export const createVolumeResolver = (
  placed: readonly PlacedChapter[]
): ((chapter: number) => number | null) => {
  const known = new Map(placed.map(({ number, volume }) => [number, volume]))
  const anchors = placed.filter(({ number }) => Number.isInteger(number))
  const spans = toSpans(anchors)
  const sizes = toSizes(spans)
  const fillable = new Map<number, boolean>()
  const longest = Math.max(PLAUSIBLE_VOLUME_SIZE, sizes?.max ?? 0)

  const resolveWhole = (chapter: number): number | null => {
    const listed = known.get(chapter)
    if (listed !== undefined) return listed
    const to = anchors.find(({ number }) => number > chapter)
    if (!to) return null
    const from = anchors.findLast(({ number }) => number < chapter) ?? {
      number: 0,
      volume: 1,
    }
    if (from.volume === to.volume) {
      const first = Math.min(spans.get(to.volume)?.first ?? chapter, chapter)
      const last = spans.get(to.volume)?.last ?? to.number
      return last - first + 1 <= longest ? to.volume : null
    }
    if (!sizes || !isWholeStep(from, to)) return null
    const start = startLimit(spans, from.volume, sizes)
    const end = endLimit(spans, to.volume, sizes)
    const gap = { from, to, start, end, sizes }
    const volume = placeInGap(gap, chapter)
    if (volume === from.volume || volume === to.volume) return volume
    const isWhole = fillable.get(from.number) ?? isFillable(gap)
    fillable.set(from.number, isWhole)
    return isWhole ? volume : null
  }

  return (chapter) => {
    const listed = known.get(chapter)
    if (listed !== undefined) return listed
    const whole = Math.floor(chapter)
    if (whole === chapter) return resolveWhole(chapter)
    const earlierPart = placed.findLast(
      ({ number }) => number > whole && number < chapter
    )
    return earlierPart?.volume ?? resolveWhole(whole)
  }
}
