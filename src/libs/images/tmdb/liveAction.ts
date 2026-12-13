/**
 * Pure verdict logic for the TMDB live-action audit: TMDB title matching used
 * to accept live-action shows, so stored TMDB art may not be anime at all.
 */

/** TMDB genre id for Animation. */
export const TMDB_ANIMATION_GENRE_ID = 16

export interface TmdbGenre {
  id: number
  name?: string
}

export type TmdbGenreVerdict = 'animated' | 'live-action' | 'unknown'

/** Empty genres are `unknown`: reported, never deleted. */
export const classifyTmdbGenres = (
  genres: readonly TmdbGenre[] | undefined
): TmdbGenreVerdict => {
  if (!genres || genres.length === 0) return 'unknown'
  return genres.some((genre) => genre.id === TMDB_ANIMATION_GENRE_ID)
    ? 'animated'
    : 'live-action'
}

/** The external id wins; the hydration task payload is the fallback. */
export const resolveTmdbId = (
  externalId: number | null | undefined,
  payloadId: number | null | undefined
): number | null => externalId ?? payloadId ?? null
