/**
 * Music source providers: in-process modules that resolve playable sources
 * (audio/video URLs) for one OP/ED track on demand. Registered in an array,
 * like the episode `VideoSourceProvider`s; no dynamic loading.
 */

export type MusicThemeType = 'OP' | 'ED'

/** What a provider needs to find a track, loaded from our DB by music id. */
export interface MusicLookup {
  readonly musicId: number
  /** MAL id of the anime the track belongs to (`anime_music.anime_id`). */
  readonly animeMalId: number
  readonly title: string
  readonly type: MusicThemeType
  /** MAL numbering; drifts from other catalogues, never match on it alone. */
  readonly sequence?: number
  readonly artists: readonly string[]
  /** Catalogue duration (`music.duration`, seconds) in ms, when known. */
  readonly durationMs?: number
}

export interface NormalizedMusicSource {
  readonly provider: string
  /** `clip` is reserved for a future episode-clip provider. */
  readonly kind: 'full' | 'clip'
  readonly audioUrl?: string
  readonly videoUrl?: string
  readonly resolution?: string
  /** Provider-side file id; AnimeThemes: `music_resolution.song_id`. */
  readonly songId?: number
  /** AnimeThemes entry id (`music_version.version_id`), used to persist. */
  readonly versionId?: number
  /** AnimeThemes entry version number (`music_version.version`). */
  readonly version?: number
  readonly startMs?: number
  readonly endMs?: number
  readonly durationMs?: number
}

export interface MusicSourceProvider {
  readonly id: string
  /** Empty array when the provider has nothing; throw only on failure. */
  resolveMusic(lookup: MusicLookup): Promise<NormalizedMusicSource[]>
}
