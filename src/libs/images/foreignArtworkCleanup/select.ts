/** Which stored rows the audit allows to delete. */
import type { MediaKey } from './types.js'

export type StoredRow = MediaKey & { id: number }

export interface Judged {
  malId: number
  verdict: string
  mediaIds: number[]
}

export const selectRows = (
  entries: readonly Judged[],
  rows: ReadonlyMap<number, StoredRow>
) => {
  const urlKey = (row: StoredRow) => `${row.animeId} ${row.src}`
  const legitimate = new Set<string>()
  for (const entry of entries)
    if (entry.verdict !== 'foreign')
      for (const id of entry.mediaIds) {
        const row = rows.get(id)
        if (row) legitimate.add(urlKey(row))
      }
  const selected: StoredRow[] = []
  let shared = 0
  let missing = 0
  for (const entry of entries) {
    if (entry.verdict !== 'foreign') continue
    for (const id of entry.mediaIds) {
      const row = rows.get(id)
      if (!row || row.animeId !== entry.malId) missing++
      else if (legitimate.has(urlKey(row))) shared++
      else selected.push(row)
    }
  }
  return { rows: selected, shared, missing }
}
