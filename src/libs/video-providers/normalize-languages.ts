/**
 * Central language normalization applied by `ProviderRegistry.resolveAll`
 * before dedup, so every provider ends up with canonical BCP-47 codes.
 */
import { canonicalizeLanguage } from '../languages/canonical.js'
import type { NormalizedSubtitleTrack, NormalizedVideoSource } from './types.js'

/** Canonical code, or null when the value is empty or unknown. */
const canonicalCode = (value: string | null | undefined): string | null =>
  value === null || value === undefined
    ? null
    : (canonicalizeLanguage(value)?.code ?? null)

/** Upstream mark of a track that only translates signs, not dialogue. */
const FORCED_LABEL_RE = /\bforced\b/i

/**
 * Canonicalizes a subtitle track. Returns null for unknown codes: the track is
 * dropped rather than shipped under an invented language. Forced tracks are
 * dropped too: they hold a handful of sign cues and Miruro lists them before
 * the full track of the same language, so a consumer that keeps one track per
 * language would show an episode without dialogue subtitles. The upstream label
 * only serves these two checks and is not persisted (`episode_subtitle` has no
 * label column; AniDev derives labels from the canonical code).
 */
export const normalizeSubtitleTrack = (
  track: NormalizedSubtitleTrack
): NormalizedSubtitleTrack | null => {
  if (track.label !== undefined && FORCED_LABEL_RE.test(track.label))
    return null
  const canonical = canonicalizeLanguage(track.language, track.label)
  if (canonical === null) return null
  return {
    provider: track.provider,
    language: canonical.code,
    src: track.src,
  }
}

/** Canonicalizes the audio and hardsub languages of a source; unknown becomes null. */
export const normalizeSourceLanguages = (
  source: NormalizedVideoSource
): NormalizedVideoSource => ({
  ...source,
  audioLanguage: canonicalCode(source.audioLanguage),
  hardsubLanguage: canonicalCode(source.hardsubLanguage),
})
