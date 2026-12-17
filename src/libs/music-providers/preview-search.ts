import {
  type PreviewHit,
  pickBestPreview,
  pickByDuration,
  previewSearchTerms,
} from './preview-match.js'
import type { MusicPreview } from './preview-types.js'
import { errorMessage, logProvider } from './run-provider.js'
import type { MusicLookup } from './types.js'

/** Whole fallback chain of one provider; below the resolver deadline. */
export const PREVIEW_BUDGET_MS = 9_000
/** One request, never more than what is left of the budget. */
export const REQUEST_TIMEOUT_MS = 4_000

export interface PreviewSearchSource {
  readonly id: string
  /** Hits for one free-text query. */
  search(term: string, signal: AbortSignal): Promise<PreviewHit[]>
  /** Hits of the lookup's artist catalogue (Deezer artist top tracks). */
  artistTracks?(lookup: MusicLookup, signal: AbortSignal): Promise<PreviewHit[]>
}

/**
 * Tries the romanized query first, then native-title and artist-first
 * queries, then the artist's tracks by duration. Stops at the first match.
 * Throws only when every request failed and nothing matched.
 */
export const searchPreviews = async (
  source: PreviewSearchSource,
  lookup: MusicLookup,
  budgetMs = PREVIEW_BUDGET_MS
): Promise<MusicPreview[]> => {
  const startedAt = Date.now()
  const nextSignal = (): AbortSignal | undefined => {
    const left = budgetMs - (Date.now() - startedAt)
    return left > 250
      ? AbortSignal.timeout(Math.min(REQUEST_TIMEOUT_MS, left))
      : undefined
  }
  let failure: unknown
  let succeeded = 0
  const attempt = async (
    run: (signal: AbortSignal) => Promise<PreviewHit[]>
  ): Promise<PreviewHit[] | undefined> => {
    const signal = nextSignal()
    if (!signal) return undefined
    try {
      const hits = await run(signal)
      succeeded++
      return hits
    } catch (error) {
      failure = error
      logProvider('warn', 'preview_query_failed', {
        provider: source.id,
        musicId: lookup.musicId,
        error: errorMessage(error),
      })
      return undefined
    }
  }

  for (const term of previewSearchTerms(lookup)) {
    const hits = await attempt((signal) => source.search(term, signal))
    const picked = hits ? pickBestPreview(source.id, lookup, hits) : []
    if (picked.length > 0) return picked
  }
  if (source.artistTracks && lookup.durationMs !== undefined) {
    const hits = await attempt(
      (signal) => source.artistTracks?.(lookup, signal) ?? Promise.resolve([])
    )
    const picked = hits ? pickByDuration(source.id, lookup, hits) : []
    if (picked.length > 0) return picked
  }
  if (succeeded === 0 && failure !== undefined) throw failure
  return []
}
