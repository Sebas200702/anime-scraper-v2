/**
 * Resume markers of the art scripts. A changed id, kind, anime set or wanted
 * type makes a new key, so nothing is skipped after ids are corrected.
 */
import type { SharedSeries } from '../tvdb/shared.js'

const phase = (ownOnly: boolean) => (ownOnly ? 'own' : 'any')

export const tvdbResumeKey = (series: SharedSeries, ownOnly = false) => {
  const kind = series.type === 'Movie' ? 'movie' : 'series'
  const wanted = Object.entries(series.missing)
    .map(([animeId, types]) => `${animeId}=${[...types].sort().join('+')}`)
    .sort()
  return `${kind}:${series.tvdbId}:${phase(ownOnly)}:${wanted.join(',')}`
}

export const tmdbResumeKey = (
  target: {
    animeId: number
    tmdbId: number
    type: string | null
    missing?: readonly string[]
  },
  ownOnly = false
) =>
  [
    target.animeId,
    target.tmdbId,
    target.type === 'Movie' ? 'movie' : 'tv',
    phase(ownOnly),
    [...(target.missing ?? [])].sort().join('+'),
  ].join(':')
