/** TMDB ids listed by TVDB records, kept only when the gate confirms them. */
import type { ArtworkGate } from './types.js'

export interface RemotePair {
  animeId: number
  tmdbId: number
  /** MAL type: it decides which TVDB record listed the id. */
  type: string | null
}

export const confirmRemoteTmdbIds = async (
  gate: ArtworkGate,
  pairs: RemotePair[]
): Promise<{ animeId: number; tmdbId: number }[]> => {
  const checked = await Promise.all(
    pairs.map(async ({ animeId, tmdbId, type }) => {
      const kind = type === 'Movie' ? 'movie' : 'tv'
      const { ok } = await gate.resolve(animeId, 'tmdb', tmdbId, kind)
      return ok ? { animeId, tmdbId } : null
    })
  )
  return checked.filter((pair) => pair !== null)
}
