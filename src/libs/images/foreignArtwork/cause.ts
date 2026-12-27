import { normTitle } from '../../../shared/tmdbCandidate.js'
import { isAnimated } from './identity.js'
import type { AnimeInfo, Owner } from './types.js'

export interface CauseInput {
  anime: AnimeInfo
  owner: Owner
  /** The same number in the other namespace is the anime. */
  twinMatches: boolean
  /** Id ani.zip gives this anime for the owner's provider. */
  anizipId: number | null
  /** A foreign TVDB title of this anime links to this TMDB id. */
  fromTvdbOwner: boolean
  /** The owner id is not the stored one, and the stored one is fine. */
  staleId: boolean
}

export interface Cause {
  cause: string
  proven: boolean
}

/** What `seedTvdbIds.matches` accepts: containment and a year of difference. */
const containmentAccepts = (anime: AnimeInfo, owner: Owner): boolean => {
  if (anime.year && owner.year && Math.abs(anime.year - owner.year) > 1)
    return false
  const target = normTitle(anime.titleEnglish || anime.title)
  if (target.length < 3) return false
  return owner.names
    .map(normTitle)
    .some(
      (name) =>
        name.length >= 3 && (name.includes(target) || target.includes(name))
    )
}

export const findCause = (input: CauseInput): Cause => {
  const { anime, owner } = input
  if (input.twinMatches) return { cause: 'namespace-mix', proven: true }
  if (input.anizipId === owner.id) return { cause: 'anizip-id', proven: true }
  if (owner.provider === 'tmdb' && input.fromTvdbOwner)
    return { cause: 'tmdb-from-wrong-tvdb-id', proven: true }
  if (containmentAccepts(anime, owner))
    return { cause: 'title-containment', proven: false }
  if (input.staleId) return { cause: 'stale-earlier-id', proven: false }
  if (isAnimated(owner) === false)
    return { cause: 'live-action-accepted', proven: false }
  return { cause: 'other', proven: false }
}
