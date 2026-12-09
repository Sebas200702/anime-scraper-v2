/**
 * Provider-agnostic video source output contract (inspired by Tatakai's
 * `streaming-sources-v3`, decoupled from Electron/runtime specifics).
 *
 * Every video source adapter (Miruro today; future providers tomorrow) produces
 * this normalized shape so the promotion pipeline writes into `episode_source`
 * and `episode_subtitle` without coupling `anidev-v2` to any single scraper.
 */

export type VideoAudioTrack = 'sub' | 'dub'
export type VideoStreamFormat = 'hls' | 'mp4' | 'webm'

export interface VideoProviderLookup {
  readonly anilistId?: number | null
  readonly malId?: number | null
  readonly episodeNumber: number
  readonly title?: string
  readonly synonyms?: readonly string[]
  readonly preferredAudio?: readonly VideoAudioTrack[]
}

export interface NormalizedVideoSource {
  readonly provider: string
  readonly serverName: string | null
  readonly audio: VideoAudioTrack
  readonly format: VideoStreamFormat
  readonly quality: string | null
  /** Opaque sealed token (e.g. Miruro) or direct upstream URL. */
  readonly src: string
  readonly headers: Readonly<Record<string, string>> | null
  /** Ordered list of candidate referers for proxy fallback, if applicable. */
  readonly refererCandidates?: readonly string[]
  /** Lower number = higher playback priority (e.g. 10 for primary, 100 default). */
  readonly priority: number
}

export interface NormalizedSubtitleTrack {
  readonly provider: string
  readonly language: string
  readonly src: string
}

export interface VideoProviderResult {
  readonly sources: readonly NormalizedVideoSource[]
  readonly subtitles: readonly NormalizedSubtitleTrack[]
}

export interface VideoSourceProvider {
  readonly id: string
  resolveEpisode(lookup: VideoProviderLookup): Promise<VideoProviderResult>
}

export interface SubtitleProviderLookup {
  readonly malId: number
  readonly anilistId?: number | null
  readonly episodeNumber: number
  readonly season?: number
  readonly title?: string
}

export interface SubtitleProvider {
  readonly id: string
  resolveSubtitles(
    lookup: SubtitleProviderLookup
  ): Promise<readonly NormalizedSubtitleTrack[]>
}
