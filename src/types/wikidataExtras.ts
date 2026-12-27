/** Types of the second layer of Wikidata facts (`wikidata-facts/extras`). */

export type ExtraKind = 'artist' | 'staff' | 'producer'

export type ExtraField =
  | 'kind'
  | 'country'
  | 'birthday'
  | 'formed_date'
  | 'formed_precision'
  | 'birthplace'
  | 'blood_type'
  | 'height'
  | 'website'

export interface ExtraEntity {
  id: number
  name: string
  /** External ids; null when absent or shared by several rows. */
  malId: number | null
  anilistId: number | null
  current: Partial<Record<ExtraField, string | null>>
  /** `staff.birthday` of the artist's person, which must agree. */
  storedBirthday: string | null
  /** A producer id that is also a magazine. */
  shared: boolean
}

/** Distinct `value` + `extra` of every property of one item. */
export type ItemClaims = Map<string, Map<string, Claim>>

export interface Claim {
  value: string
  extra?: string
  precision?: number
}

export interface EntityLinkRow {
  id: number
  site: string
  url: string
  type: 'INFO' | 'SOCIAL'
}

export interface ExtrasStore {
  load(kind: ExtraKind, limit?: number): Promise<ExtraEntity[]>
  /** Fill-only; returns how many rows changed. */
  fill(
    kind: ExtraKind,
    field: ExtraField,
    rows: { id: number; value: string | number }[]
  ): Promise<number>
  /** Inserts missing links only; returns how many were added. */
  addLinks(kind: ExtraKind, rows: EntityLinkRow[]): Promise<number>
}

export interface ExtrasKindReport {
  targets: number
  matched: number
  failedChunks: number
  conflicts: number[]
  ambiguousIds: number[]
  fields: Partial<
    Record<ExtraField, { found: number; filled: number; ambiguous: number }>
  >
  /** Links found (would be added in a dry run), by site. */
  links: Record<string, number>
  linksAdded: number
  reasons: Record<string, number>
  samples: {
    id: number
    name: string
    item: string
    values: Record<string, string | number>
  }[]
}

export type ExtrasReport = Partial<Record<ExtraKind, ExtrasKindReport>>
