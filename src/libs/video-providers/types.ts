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

export interface SkipTime {
  readonly kind: 'Opening' | 'Ending'
  readonly startSeconds: number
  readonly endSeconds: number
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
  /**
   * Spoken language of the stream, BCP-47 (`ja`, `en`, `es-419`, `es`).
   * Providers set it; `ProviderRegistry.resolveAll` canonicalizes it and
   * nulls values it cannot recognize.
   */
  readonly audioLanguage: string | null
  /** Burned-in subtitle language (hardsub), same canonical form; null if none. */
  readonly hardsubLanguage: string | null
  /** Provider storyboard (WebVTT with sprite cues); omitted when absent. */
  readonly thumbnails?: {
    readonly url: string
    readonly headers?: Readonly<Record<string, string>>
  }
  /**
   * OP/ED segments of this exact file, as its provider reported them; omitted
   * when absent. Never valid for another source.
   */
  readonly skipTimes?: readonly SkipTime[]
}

export interface NormalizedSubtitleTrack {
  readonly provider: string
  readonly language: string
  /** Upstream label, kept to disambiguate truncated codes (`po` + `POL`). */
  readonly label?: string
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
