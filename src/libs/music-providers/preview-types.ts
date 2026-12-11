import type { MusicLookup } from './types.js'

/**
 * A 30 s try-before-play clip. Never a player source: the URLs are short-lived
 * (Deezer signs them) and are not persisted.
 */
export interface MusicPreview {
  readonly provider: string
  readonly previewUrl: string
  readonly trackName: string
  readonly artistName: string
  readonly artworkUrl?: string
  readonly durationMs?: number
  /** Title similarity of the hit against our track, `0.6..1`. */
  readonly matchScore: number
}

export interface MusicPreviewProvider {
  readonly id: string
  /** Empty array when nothing matches; throw only on failure. */
  resolvePreview(lookup: MusicLookup): Promise<MusicPreview[]>
}
