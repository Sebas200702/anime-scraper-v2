import { keepVolumeOrder } from './order.js'
import { createVolumeResolver } from './resolver.js'
import type { PlacedChapter, StoredVolumeRow, VolumeChange } from './types.js'

/**
 * Mark in `sources` of a row whose volume was worked out here, not reported.
 * A marked volume is never evidence for another one, and any reported volume
 * replaces it.
 */
export const INFERRED_VOLUME = 'volume-inferred'

/** Chapters a last volume may take, against the longest one known. */
const LAST_VOLUME_SLACK = 2
const USUAL_VOLUME_SIZE = 12

/**
 * Volumes a finished work is known to end with: everything in a work of one
 * volume, and what follows the last known chapter when that is already in
 * the last volume.
 */
const resolveEnd = (
  kept: readonly PlacedChapter[],
  total: number | null
): ((chapter: number) => number | null) => {
  const last = kept.at(-1)
  if (!total || (last && last.volume !== total)) return () => null
  if (total === 1) return () => 1
  if (!last) return () => null
  const sizes = new Map<number, number>()
  for (const { volume } of kept) sizes.set(volume, (sizes.get(volume) ?? 0) + 1)
  const longest = Math.max(USUAL_VOLUME_SIZE, ...sizes.values())
  const start = kept.find(({ volume }) => volume === total)?.number ?? 0
  return (chapter) =>
    chapter > last.number && chapter - start < longest * LAST_VOLUME_SLACK
      ? total
      : null
}

/**
 * Settles the volume of every stored chapter of one work: reported volumes
 * out of order are mislabels and go, and the chapters left without one take
 * the volume the others prove.
 *
 * @param rows - Every stored chapter of the work, in any order
 * @param total - Volumes of the work once finished, else `null`
 * @returns Only the rows that change
 */
export const placeVolumes = (
  rows: readonly StoredVolumeRow[],
  total: number | null = null
): VolumeChange[] => {
  const reported = rows
    .flatMap(({ number, volume, sources }) =>
      volume === null || sources.includes(INFERRED_VOLUME)
        ? []
        : [{ number: Number(number), volume: Number(volume) }]
    )
    .sort((a, b) => a.number - b.number)
  const kept = keepVolumeOrder(reported)
  const keptNumbers = new Set(kept.map(({ number }) => number))
  const resolveInner = createVolumeResolver(kept)
  const resolveLast = resolveEnd(kept, total)
  return rows.flatMap(({ number, volume, sources }) => {
    const chapter = Number(number)
    const next = resolveInner(chapter) ?? resolveLast(chapter)
    const isInferred = next !== null && !keptNumbers.has(chapter)
    const isSame =
      (volume === null ? null : Number(volume)) === next &&
      sources.includes(INFERRED_VOLUME) === isInferred
    if (isSame) return []
    const origins = sources.filter((source) => source !== INFERRED_VOLUME)
    return [
      {
        number,
        volume: next === null ? null : String(next),
        sources: isInferred ? [...origins, INFERRED_VOLUME] : origins,
      },
    ]
  })
}
