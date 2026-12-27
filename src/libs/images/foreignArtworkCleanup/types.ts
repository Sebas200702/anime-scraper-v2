export type IdProvider = 'tvdb' | 'tmdb'
export type IdKind = 'series' | 'movie' | 'tv'

/** An `anime_media` row by its natural key. */
export interface MediaKey {
  animeId: number
  mediaType: string
  source: string
  src: string
}

/** A provider number judged foreign for one anime. */
export interface IdChange {
  animeId: number
  provider: IdProvider
  oldId: number
  newId: number | null
  newKind: IdKind | null
  /** The number is in `anime_external_ids`. */
  stored: boolean
}

export interface ThumbKey {
  animeId: number
  number: number
  mediaType: string
  source: string
  src: string
}

export interface TitleKey {
  animeId: number
  number: number
  title: string
}

export interface CleanupPlan {
  media: MediaKey[]
  ids: IdChange[]
  thumbs: ThumbKey[]
  titles: TitleKey[]
}
