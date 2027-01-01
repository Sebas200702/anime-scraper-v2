import type { PlacedChapter } from './types.js'

interface Chain<T> {
  readonly row: T
  readonly previous: Chain<T> | undefined
  /** Different volumes in the chain. */
  readonly volumes: number
  readonly length: number
}

const isBetter = (
  a: { volumes: number; length: number },
  b: { volumes: number; length: number } | undefined
) =>
  !b ||
  a.volumes > b.volumes ||
  (a.volumes === b.volumes && a.length > b.length)

/**
 * The rows whose volumes never go down as chapters go up, choosing the
 * sequence with the most volumes (then the most chapters).
 *
 * @remarks
 * Counting volumes first matters in both directions: one early chapter tagged
 * `70` must not discard volumes 1 to 69, and a long tail of new chapters
 * tagged `1` (MangaPlus) must not discard the real volumes before it.
 *
 * @param rows - By chapter number ascending
 */
export const keepVolumeOrder = <T extends PlacedChapter>(
  rows: readonly T[]
): T[] => {
  const ending = new Map<number, Chain<T>>()
  for (const row of rows) {
    let best: Chain<T> | undefined
    for (const [volume, previous] of ending) {
      if (volume > row.volume) continue
      const next = {
        row,
        previous,
        volumes: previous.volumes + (volume === row.volume ? 0 : 1),
        length: previous.length + 1,
      }
      if (isBetter(next, best)) best = next
    }
    ending.set(
      row.volume,
      best ?? { row, previous: undefined, volumes: 1, length: 1 }
    )
  }
  let chain: Chain<T> | undefined
  for (const end of ending.values()) if (isBetter(end, chain)) chain = end
  const kept: T[] = []
  for (; chain; chain = chain.previous) kept.push(chain.row)
  return kept.reverse()
}
