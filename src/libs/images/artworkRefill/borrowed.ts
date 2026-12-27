/**
 * A movie may show the art of the series of its franchise, but only for the
 * types it has no art of, and never that series' posters.
 */
import type { OwnerKind, Verdict } from '../foreignArtwork/types.js'

export interface ConfirmedOwner {
  animeType: string | null
  kind: OwnerKind
  verdict: Verdict
}

export const isBorrowed = ({ animeType, kind, verdict }: ConfirmedOwner) =>
  animeType === 'Movie' && kind !== 'movie' && verdict === 'franchise'

/**
 * @param wanted - media types the run asks for
 * @param lacking - media types the anime has no row of
 * @param ownOnly - first pass: every movie gets its own art before any borrows
 */
export const typesFor = (
  owner: ConfirmedOwner,
  wanted: readonly string[],
  lacking: readonly string[],
  ownOnly: boolean
): string[] => {
  if (!isBorrowed(owner)) return [...wanted]
  if (ownOnly) return []
  return wanted.filter((type) => type !== 'poster' && lacking.includes(type))
}
