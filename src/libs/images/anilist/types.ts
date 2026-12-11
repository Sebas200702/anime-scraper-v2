/** Shapes shared by the AniList image backfill (parsed, not raw GraphQL). */

export interface AniStaffNode {
  id: number
  /** Every spelling AniList knows: full, native and alternatives. */
  names: string[]
  image: string | null
}

export interface AniVoiceActor extends AniStaffNode {
  /** `languageV2` as AniList spells it (e.g. `Japanese`). */
  language: string | null
}

export interface AniMediaStaff {
  mediaId: number
  nodes: AniStaffNode[]
  hasNextPage: boolean
}

export interface AniMangaImages {
  cover: string | null
  banner: string | null
}

export interface GraphqlPayload {
  data?: unknown
  errors?: unknown
}
