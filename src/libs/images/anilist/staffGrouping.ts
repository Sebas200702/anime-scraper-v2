/** Groups rows by key; groups holding staff without an image come first. */
export const prioritized = <T extends { hasImage: boolean }>(
  groups: Map<number, T[]>
): [number, T[]][] =>
  [...groups.entries()].sort(([ka, a], [kb, b]) => {
    const missing = (rows: T[]) => new Set(rows.filter((r) => !r.hasImage)).size
    return missing(b) - missing(a) || ka - kb
  })

export const groupBy = <T>(
  rows: T[],
  key: (row: T) => number
): Map<number, T[]> => {
  const out = new Map<number, T[]>()
  for (const row of rows) out.set(key(row), [...(out.get(key(row)) ?? []), row])
  return out
}
