/** The gate every path that stores TVDB or TMDB art goes through. */
import { buildContexts } from './contexts.js'
import { createArtworkGate } from './gate.js'
import { dbContextSource } from './source.js'

export type { ArtworkGate } from './types.js'

export const artworkGate = createArtworkGate({
  loadContexts: (ids) => buildContexts(ids, dbContextSource),
  async loadOwner(provider, kind, id) {
    // Loaded on demand: the TMDB reader imports `services/tmdb`.
    const load =
      provider === 'tvdb'
        ? (await import('../images/foreignArtwork/tvdbOwner.js')).loadTvdbOwner
        : (await import('../images/foreignArtwork/tmdbOwner.js')).loadTmdbOwner
    return (await load(kind, id)).owner
  },
  log: (line) => console.warn(line),
})
