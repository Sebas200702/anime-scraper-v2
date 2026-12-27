/** Types of the Wikidata facts enrichment (`libs/wikidata-facts`). */

export type FactKind = 'staff' | 'character' | 'producer'

export type FactField =
  | 'gender'
  | 'date_of_birth'
  | 'birthday'
  | 'blood_type'
  | 'height'
  | 'established'

export interface Entity {
  /** Primary key in our table. */
  id: number
  malId: number | null
  /** Null when absent, conflicting or shared by several rows. */
  anilistId: number | null
  /** Stored values by column, as text; missing / empty = fillable. */
  current: Partial<Record<FactField, string | null>>
}

export interface WikiDate {
  year: number
  month: number
  day: number
  precision: 9 | 10 | 11
}

export interface Claim {
  time: string
  precision: number
}

/** Every distinct raw value one Wikidata item holds. */
export interface RawFacts {
  genders: Set<string>
  births: Map<string, Claim>
  bloods: Set<string>
  heights: Map<string, { amount: string; unit: string }>
  inceptions: Map<string, Claim>
  monthDayOnly: boolean
}

export interface FillRow {
  id: number
  value: string | number
}

export interface FieldCount {
  found: number
  filled: number
  skipped: number
  ambiguous: number
}

export interface KindFactsReport {
  targets: number
  matched: number
  /** Of `matched`, those found only through the AniList id. */
  matchedByAnilistOnly: number
  failedChunks: number
  /** Entity ids whose MAL and AniList ids point to different items. */
  conflicts: number[]
  /** Entity ids with one external id on several items. */
  ambiguousIds: number[]
  fields: Partial<Record<FactField, FieldCount>>
  skippedReasons: Record<string, number>
}

export type FactsReport = Partial<Record<FactKind, KindFactsReport>>

export interface FactsStore {
  load(kind: FactKind, limit?: number): Promise<Entity[]>
  /** Fill-only write; returns how many rows actually changed. */
  fill(kind: FactKind, field: FactField, rows: FillRow[]): Promise<number>
}
