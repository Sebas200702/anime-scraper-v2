/** A chapter number with its volume. */
export interface PlacedChapter {
  readonly number: number
  readonly volume: number
}

/** First and last whole chapter known in a volume. */
export interface VolumeSpan {
  first: number
  last: number
  /** Whole chapters listed between both. */
  listed: number
}

/** Fewest and most chapters the work has put in a complete volume. */
export interface VolumeSizes {
  readonly min: number
  readonly max: number
}

/** Earliest and latest chapter a limit between volumes can fall on. */
export type Range = readonly [earliest: number, latest: number]

/** What the placement reads of a stored `manga_chapter_info` row. */
export interface StoredVolumeRow {
  readonly number: string
  readonly volume: string | null
  readonly sources: readonly string[]
}

/** A stored row whose volume or mark has to change. */
export interface VolumeChange {
  readonly number: string
  readonly volume: string | null
  readonly sources: string[]
}
