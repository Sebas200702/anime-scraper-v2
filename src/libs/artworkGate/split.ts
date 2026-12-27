/**
 * Anime sharing one TVDB id, split by the confirmed kind of their title: a
 * movie and a show with the same number are fetched apart.
 */
import type { SharedSeries } from '../images/tvdb/shared.js'
import type { ArtworkGate } from './types.js'

export const splitByOwner = async (
  series: SharedSeries,
  gate: ArtworkGate
): Promise<{ groups: SharedSeries[]; rejected: number }> => {
  const groups = new Map<string, SharedSeries>()
  let rejected = 0
  for (const [animeId, types] of Object.entries(series.missing)) {
    const result = await gate.resolve(Number(animeId), 'tvdb', series.tvdbId)
    if (!result.ok) {
      rejected++
      continue
    }
    const type = result.kind === 'movie' ? 'Movie' : null
    const group = groups.get(result.kind) ?? {
      tvdbId: series.tvdbId,
      type,
      missing: {},
    }
    group.missing[animeId] = types
    groups.set(result.kind, group)
  }
  return { groups: [...groups.values()], rejected }
}
