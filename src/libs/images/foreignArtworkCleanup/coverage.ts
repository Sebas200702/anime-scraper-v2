/** Which anime end up without a kind of art they had. */
import type { StoredRow } from './select.js'

export const COVERAGE_TYPES = ['poster', 'background', 'banner', 'clearlogo']

/** Posters are kept when every poster of the anime would go. */
export const keepLastPosters = (
  all: Iterable<StoredRow>,
  selected: readonly StoredRow[]
) => {
  const removed = new Set(selected.map((row) => row.id))
  const survivors = new Set<number>()
  for (const row of all)
    if (row.mediaType === 'poster' && !removed.has(row.id))
      survivors.add(row.animeId)
  const keep = (row: StoredRow) =>
    row.mediaType === 'poster' && !survivors.has(row.animeId)
  return {
    rows: selected.filter((row) => !keep(row)),
    kept: selected.filter(keep),
  }
}

export const lostCoverage = (
  all: Iterable<StoredRow>,
  selected: readonly StoredRow[]
) => {
  const removed = new Set(selected.map((row) => row.id))
  const before = new Set<string>()
  const after = new Set<string>()
  for (const row of all) {
    const key = `${row.mediaType} ${row.animeId}`
    before.add(key)
    if (!removed.has(row.id)) after.add(key)
  }
  return Object.fromEntries(
    COVERAGE_TYPES.map((type) => [
      type,
      [...before]
        .filter((key) => key.startsWith(`${type} `) && !after.has(key))
        .map((key) => Number(key.split(' ')[1])),
    ])
  ) as Record<string, number[]>
}
