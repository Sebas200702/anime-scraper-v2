interface DumpDocument {
  data?: { sources?: string[] }[]
}

const idFrom = (sources: string[], host: string): number | null => {
  const found = sources.find((s) => s.includes(host))
  const match = found?.match(/\/anime\/(\d+)/)
  return match ? Number(match[1]) : null
}

/** MAL id → AniDB id from the anime-offline-database `sources` URLs. */
export const buildMalToAnidbMap = (
  document: DumpDocument
): Map<number, number> => {
  const map = new Map<number, number>()
  for (const entry of document.data ?? []) {
    const sources = entry.sources ?? []
    const malId = idFrom(sources, 'myanimelist.net/anime/')
    const anidbId = idFrom(sources, 'anidb.net/anime/')
    if (malId && anidbId && !map.has(malId)) map.set(malId, anidbId)
  }
  return map
}
