import type { ReferenceRow } from './types.js'

interface DumpDocument {
  data?: { sources?: string[] }[]
}

const idFromSources = (
  sources: string[] | undefined,
  host: string
): number | null => {
  const found = sources?.find((s) => s.includes(host))
  const match = found?.match(/\/anime\/(\d+)/)
  return match ? Number(match[1]) : null
}

/**
 * Convierte el dump `anime-offline-database` (release `-minified.json`,
 * `{ data: [...] }`) en filas de referencia. Solo entries con MAL id de
 * *anime*; si un MAL id se repite gana la primera entry.
 */
export const parseDumpReference = (document: DumpDocument) => {
  const rows: ReferenceRow[] = []
  const seen = new Set<number>()
  let duplicates = 0
  let skipped = 0
  for (const entry of document.data ?? []) {
    const malId = idFromSources(entry.sources, 'myanimelist.net')
    if (!malId) {
      skipped++
      continue
    }
    if (seen.has(malId)) {
      duplicates++
      continue
    }
    seen.add(malId)
    rows.push({
      malId,
      kitsuId: idFromSources(entry.sources, 'kitsu.'),
      anilistId: idFromSources(entry.sources, 'anilist.co'),
      tvdbId: null,
      source: 'offline-db',
    })
  }
  return { rows, duplicates, skipped }
}
