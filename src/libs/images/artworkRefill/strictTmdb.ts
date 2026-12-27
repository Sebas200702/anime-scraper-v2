/** Strict TMDB pick: same title, kind and year; several ids are ambiguous. */
import {
  type TmdbCandidate,
  type TmdbCandidateRow,
  isAcceptableTmdbCandidate,
} from '../../../shared/tmdbCandidate.js'

export const pickTmdbId = (
  candidates: (TmdbCandidate & { id: number })[],
  row: TmdbCandidateRow
): { id: number | null; ambiguous: boolean } => {
  const kind = row.type === 'Movie' ? 'movie' : 'tv'
  const year = (c: TmdbCandidate) => Number(c.firstAirDate?.slice(0, 4))
  const valid = row.year
    ? candidates.filter(
        (c) =>
          c.mediaType === kind && year(c) && isAcceptableTmdbCandidate(c, row)
      )
    : []
  const idsOf = (list: typeof valid) => [...new Set(list.map((c) => c.id))]
  const all = idsOf(valid)
  const exact = idsOf(valid.filter((c) => year(c) === row.year))
  const ids = all.length > 1 && exact.length === 1 ? exact : all
  return {
    id: ids.length === 1 ? (ids[0] as number) : null,
    ambiguous: ids.length > 1,
  }
}
