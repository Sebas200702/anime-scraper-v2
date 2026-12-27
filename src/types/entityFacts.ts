/** Types of the entity facts loader (`libs/entity-facts`). */

export type EntityKind =
  | 'staff'
  | 'artist'
  | 'character'
  | 'studio'
  | 'magazine'

export type FactSource = 'wikidata' | 'biography' | 'animethemes'

/** When an award was given and for what; unknown keys are left out. */
export interface AwardDetail {
  year?: number
  work?: string
}

export interface Fact {
  kind: string
  value: string
  source: FactSource
  position?: number
  details?: AwardDetail[]
}

export interface ExternalId {
  source: string
  value: string
}

export interface ProfileLink {
  site: string
  url: string
}

/** Everything one source says about one entity. */
export interface Draft {
  columns: Record<string, string | number>
  facts: Fact[]
  ids: ExternalId[]
  links: ProfileLink[]
}

export interface Target {
  id: number
  name: string
  /** External ids; null when absent or shared by several rows. */
  malId: number | null
  anilistId: number | null
  about: string | null
  /** The row as it is, to know which columns are empty. */
  current: Record<string, unknown>
}

export interface Member {
  group: number
  member: number
  source: FactSource
}
