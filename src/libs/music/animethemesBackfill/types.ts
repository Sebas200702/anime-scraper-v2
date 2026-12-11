/** Shapes shared by the AnimeThemes backfill (parse -> match -> plan -> write). */

export type ThemeType = 'OP' | 'ED'

export interface ThemeVideo {
  /** AnimeThemes video id: stored as `music_resolution.song_id`. */
  id: number
  resolution: string
  audioUrl: string
  videoUrl: string
}

export interface ThemeEntry {
  /** AnimeThemes entry id: stored as `music_version.version_id`. */
  id: number
  version: number
  videos: ThemeVideo[]
}

export interface ParsedTheme {
  id: number
  type: ThemeType
  sequence: number | null
  title: string
  entries: ThemeEntry[]
}

export interface ParsedAnime {
  malId: number
  slug: string
  themes: ParsedTheme[]
}

/** One of our tracks on one anime (`anime_music` row joined to `music`). */
export interface TrackRow {
  id: number
  animeId: number
  type: string
  title: string | null
  sequence: number | null
  playable: boolean
}

export interface Match {
  trackId: number
  animeId: number
  theme: ParsedTheme
}

export interface AmbiguousTheme {
  theme: ParsedTheme
  trackIds: number[]
}

export interface MatchResult {
  matches: Match[]
  ambiguous: AmbiguousTheme[]
  unmatchedThemes: ParsedTheme[]
  unmatchedTracks: TrackRow[]
  /** Themes that matched a track which already had a playable resolution. */
  alreadyPlayable: number
}

/** What is already stored, to keep inserts idempotent. */
export interface StoredState {
  /** `music_version.version_id` -> `music_id`. */
  versionOwner: Map<number, number>
  /** `${song_id}:${resolution}` of every stored `music_resolution`. */
  resolutionKeys: Set<string>
}

export interface VersionRow {
  musicId: number
  version: number
  versionId: number
}

export interface ResolutionRow {
  musicVersionId: number
  songId: number
  resolution: string
  audioUrl: string
  videoUrl: string
}

export interface InsertPlan {
  versions: VersionRow[]
  resolutions: ResolutionRow[]
  /** Tracks that receive at least one new resolution. */
  tracks: number[]
  /** Tracks skipped because the entry id already belongs to another track. */
  conflicts: number[]
}
