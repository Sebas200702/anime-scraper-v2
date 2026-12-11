import type { MusicLookup } from './types.js'

/** What one lyric source found. At least one of `synced` / `plain` is set. */
export interface LyricsCandidate {
  readonly source: string
  /** Timed LRC text (`[mm:ss.xx]line`). */
  readonly synced?: string
  readonly plain?: string
  /** Translated lyrics, LRC or plain (NetEase `tlyric`). */
  readonly translation?: string
  /** Title similarity of the hit against our track, `0.6..1`. */
  readonly matchScore: number
}

export interface MusicLyricsProvider {
  readonly id: string
  /** `null` when the source has nothing; throw only on failure. */
  resolveLyrics(lookup: MusicLookup): Promise<LyricsCandidate | null>
}

/** Final answer of `POST /v1/resolve-lyrics`. */
export interface ResolvedLyrics {
  readonly source: string
  readonly synced: boolean
  /** Present when `synced`. */
  readonly lrc?: string
  readonly plain?: string
  readonly translation?: string
  readonly matchScore: number
}
