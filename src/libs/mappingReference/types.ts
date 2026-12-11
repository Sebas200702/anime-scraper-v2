/** Fila de `ingest.anime_mapping_reference` (clave: MAL id). */
export interface ReferenceRow {
  malId: number
  kitsuId: number | null
  anilistId: number | null
  tvdbId: number | null
  /** `offline-db` (dump manami) o `kitsu-api` (cruce inverso de Kitsu). */
  source: string
}

export interface LoadCounts {
  fromDump: number
  fromKitsuApi: number
  withKitsu: number
  withTvdb: number
  withAnilist: number
  /** MAL ids propios sin kitsu en el dump (candidatos al cruce inverso). */
  uncovered: number
}
