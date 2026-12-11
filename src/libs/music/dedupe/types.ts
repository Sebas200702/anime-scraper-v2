/** Una pista con lo necesario para agruparla y elegir sobreviviente. */
export interface TrackRow {
  id: number
  title: string | null
  type: string
  /** Nombres crudos de `artist.name` vía `music_artist`. */
  artists: string[]
  animeIds: number[]
  media: number
  streams: number
  versions: number
}

export type GroupKind = 'same-anime' | 'cross-anime'

export interface MergeGroup {
  kind: GroupKind
  survivor: number
  tracks: TrackRow[]
}

export interface GroupingResult {
  groups: MergeGroup[]
  /** Grupos mayores que `MAX_GROUP_SIZE`: se reportan, no se fusionan. */
  suspicious: MergeGroup[]
}

/** Filas movidas por tabla y pistas borradas en una fusión. */
export interface MergeCounts {
  anime_music: number
  music_artist: number
  music_media: number
  music_stream: number
  music_version: number
  deleted: number
}
