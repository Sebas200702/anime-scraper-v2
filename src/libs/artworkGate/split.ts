/**
 * Anime sharing one TVDB id, split by the confirmed kind of their title: a
 * movie and a show with the same number are fetched apart. A movie inside a
 * franchise series keeps only the types `typesFor` lets it borrow.
 */
import { typesFor } from '../images/artworkRefill/borrowed.js'
import type { SharedSeries } from '../images/tvdb/shared.js'
import type { ArtworkGate } from './types.js'

export const splitByOwner = async (
  series: SharedSeries,
  gate: ArtworkGate,
  ownOnly = false
): Promise<{ groups: SharedSeries[]; rejected: number }> => {
  const groups = new Map<string, SharedSeries>()
  let rejected = 0
  for (const [animeId, types] of Object.entries(series.missing)) {
    const result = await gate.resolve(Number(animeId), 'tvdb', series.tvdbId)
    if (!result.ok) {
      rejected++
      continue
    }
    // `series.type` is `Movie` only when every anime of the group is one.
    const allowed = typesFor(
      { animeType: series.type, kind: result.kind, verdict: result.verdict },
      types,
      series.lacking?.[animeId] ?? types,
      ownOnly
    )
    if (allowed.length === 0) continue
    const type = result.kind === 'movie' ? 'Movie' : null
    const group = groups.get(result.kind) ?? {
      tvdbId: series.tvdbId,
      type,
      missing: {},
    }
    group.missing[animeId] = allowed
    groups.set(result.kind, group)
  }
  return { groups: [...groups.values()], rejected }
}
