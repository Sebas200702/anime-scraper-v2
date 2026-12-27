export type Provider = 'tvdb' | 'tmdb'
export type OwnerKind = 'series' | 'movie' | 'tv'

/** Our anime, as the audit compares it. */
export interface AnimeInfo {
  malId: number
  title: string
  titleEnglish: string | null
  titleJapanese: string | null
  synonyms: string[]
  type: string | null
  year: number | null
  members: number
  /** Series id in the curated MAL -> TheTVDB reference. */
  refTvdbId: number | null
}

/** A provider title, trimmed to what identity needs. */
export interface Owner {
  provider: Provider
  kind: OwnerKind
  id: number
  /** Name, original name, aliases and translations. */
  names: string[]
  year: number | null
  endYear: number | null
  genres: string[]
  language: string | null
  malIds: number[]
  links: { tvdb?: number; tmdb?: number; imdb?: string; anidb?: string }
  /** Image paths the title lists (TMDB). */
  files?: string[]
  overview?: string
}

export type Verdict = 'match' | 'franchise' | 'foreign' | 'review'
export type ForeignReason = 'live-action' | 'different-title' | 'year-gap'

export interface Judgement {
  verdict: Verdict
  reason?: ForeignReason
  evidence: string
}
