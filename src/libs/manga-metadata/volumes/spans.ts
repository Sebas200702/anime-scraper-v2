import type { PlacedChapter, Range, VolumeSizes, VolumeSpan } from './types.js'

/** Complete volumes needed before their sizes count as a pattern. */
const MIN_COMPLETE_VOLUMES = 3

/** Known extent of each volume. */
export const toSpans = (
  anchors: readonly PlacedChapter[]
): Map<number, VolumeSpan> => {
  const spans = new Map<number, VolumeSpan>()
  for (const { number, volume } of anchors) {
    const span = spans.get(volume)
    if (span) {
      span.last = number
      span.listed += 1
    } else {
      spans.set(volume, { first: number, last: number, listed: 1 })
    }
  }
  return spans
}

/** First chapter of a volume, when the previous volume ends right before. */
const provenStart = (
  spans: ReadonlyMap<number, VolumeSpan>,
  volume: number
): number | undefined => {
  const first = spans.get(volume)?.first
  if (volume === 1) return first === undefined ? 1 : Math.min(first, 1)
  return first !== undefined && spans.get(volume - 1)?.last === first - 1
    ? first
    : undefined
}

/** Last chapter of a volume, when the next volume starts right after. */
const provenEnd = (
  spans: ReadonlyMap<number, VolumeSpan>,
  volume: number
): number | undefined => {
  const last = spans.get(volume)?.last
  return last !== undefined && spans.get(volume + 1)?.first === last + 1
    ? last
    : undefined
}

/**
 * Sizes of the volumes known from first to last chapter; `undefined` when
 * they are too few to tell how the work is collected.
 */
export const toSizes = (
  spans: ReadonlyMap<number, VolumeSpan>
): VolumeSizes | undefined => {
  const sizes = [...spans].flatMap(([volume, { first, last, listed }]) =>
    listed === last - first + 1 &&
    provenStart(spans, volume) === first &&
    provenEnd(spans, volume) === last
      ? [listed]
      : []
  )
  return sizes.length < MIN_COMPLETE_VOLUMES
    ? undefined
    : { min: Math.min(...sizes), max: Math.max(...sizes) }
}

/** Where a volume starts: proven, or as far back as the largest size allows. */
export const startLimit = (
  spans: ReadonlyMap<number, VolumeSpan>,
  volume: number,
  sizes: VolumeSizes
): Range => {
  const proven = provenStart(spans, volume)
  if (proven !== undefined) return [proven, proven]
  const { first, last } = spans.get(volume) ?? { first: 1, last: 1 }
  return [last + 1 - sizes.max, first]
}

/** Where the next volume starts: proven, or as far as the sizes allow. */
export const endLimit = (
  spans: ReadonlyMap<number, VolumeSpan>,
  volume: number,
  sizes: VolumeSizes
): Range => {
  const proven = provenEnd(spans, volume)
  if (proven !== undefined) return [proven + 1, proven + 1]
  const { first, last } = spans.get(volume) ?? { first: 1, last: 1 }
  return [last + 1, first + sizes.max]
}
