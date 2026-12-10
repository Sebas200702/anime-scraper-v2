import type { LoadCounts, ReferenceRow } from './types.js'

export interface LoadDeps {
  ensureTable(): Promise<void>
  upsert(rows: ReferenceRow[]): Promise<number>
  /** MAL ids de nuestra tabla `anime`. */
  listAnimeMalIds(): Promise<number[]>
  /** Cruce inverso de Kitsu para un lote de MAL ids (MAL id → kitsu id). */
  reverseBatch(malIds: number[]): Promise<Map<number, number>>
  /** Barrido `thetvdb/series` de Kitsu (kitsu id → tvdb id). */
  tvdbSweep(): Promise<Map<number, number>>
}

export interface LoadOptions {
  dry: boolean
  dumpRows: ReferenceRow[]
  /** Tope de MAL ids consultados al cruce inverso de Kitsu. */
  limit?: number
  /** Sin barrido de TVDB (los `tvdb_id` quedan null). */
  skipTvdb?: boolean
  batchSize?: number
  onProgress?: (message: string) => void
}

const UPSERT_CHUNK = 2000

/**
 * Orquesta la carga de `ingest.anime_mapping_reference`: dump → cruce inverso
 * de Kitsu para los MAL ids propios sin kitsu → tvdb por kitsu id verificado.
 * Con `dry` solo lee y cuenta: ni crea la tabla ni escribe.
 */
export const runLoad = async (
  deps: LoadDeps,
  options: LoadOptions
): Promise<LoadCounts> => {
  const { dry, dumpRows, limit, skipTvdb, batchSize = 20, onProgress } = options
  const byMal = new Map(dumpRows.map((row) => [row.malId, { ...row }]))

  const ours = await deps.listAnimeMalIds()
  const uncoveredAll = ours.filter((malId) => !byMal.get(malId)?.kitsuId)
  const uncovered = limit ? uncoveredAll.slice(0, limit) : uncoveredAll

  let fromKitsuApi = 0
  for (let i = 0; i < uncovered.length; i += batchSize) {
    const batch = uncovered.slice(i, i + batchSize)
    const found = await deps.reverseBatch(batch)
    for (const [malId, kitsuId] of found) {
      const existing = byMal.get(malId)
      if (existing) {
        existing.kitsuId = kitsuId
        existing.source = 'kitsu-api'
      } else {
        byMal.set(malId, {
          malId,
          kitsuId,
          anilistId: null,
          tvdbId: null,
          source: 'kitsu-api',
        })
      }
      fromKitsuApi++
    }
    if ((i / batchSize + 1) % 50 === 0) {
      onProgress?.(
        `  … ${Math.min(i + batchSize, uncovered.length)}/${uncovered.length} MAL ids`
      )
    }
  }

  if (!skipTvdb) {
    const tvdbByKitsu = await deps.tvdbSweep()
    for (const row of byMal.values()) {
      if (row.kitsuId !== null) {
        row.tvdbId = tvdbByKitsu.get(row.kitsuId) ?? null
      }
    }
  }

  const rows = [...byMal.values()]
  if (!dry) {
    await deps.ensureTable()
    for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
      await deps.upsert(rows.slice(i, i + UPSERT_CHUNK))
    }
  }

  return {
    fromDump: dumpRows.length,
    fromKitsuApi,
    withKitsu: rows.filter((r) => r.kitsuId !== null).length,
    withTvdb: rows.filter((r) => r.tvdbId !== null).length,
    withAnilist: rows.filter((r) => r.anilistId !== null).length,
    uncovered: uncoveredAll.length,
  }
}
