/** Strict matching of TheTVDB search hits against one MAL anime. */
import { titleKey } from '../libs/images/foreignArtwork/names.js'

export interface TvdbCandidate {
  tvdb_id: string
  name: string
  year?: string
  type?: string
  aliases?: string[]
}

export interface TvdbCandidateRow {
  title: string
  title_english?: string | null
  title_japanese?: string | null
  year: number | null
  type: string | null
}

/**
 * Same kind, both years known and within 1, and a name or alias equal to one
 * of the anime's titles. A partial name is never enough.
 */
export const isAcceptableTvdbCandidate = (
  candidate: TvdbCandidate,
  row: TvdbCandidateRow
): boolean => {
  if (candidate.type !== (row.type === 'Movie' ? 'movie' : 'series'))
    return false
  const year = Number(candidate.year)
  if (!row.year || !year || Math.abs(year - row.year) > 1) return false
  const ours = new Set(
    [row.title, row.title_english, row.title_japanese]
      .map(titleKey)
      .filter(Boolean)
  )
  return [candidate.name, ...(candidate.aliases ?? [])].some((name) =>
    ours.has(titleKey(name))
  )
}

/** The one accepted id; several ids without a single exact year are ambiguous. */
export const pickTvdbId = (
  candidates: TvdbCandidate[],
  row: TvdbCandidateRow
): { tvdbId: number | null; ambiguous: boolean } => {
  const valid = candidates.filter((c) => isAcceptableTvdbCandidate(c, row))
  const idsOf = (list: TvdbCandidate[]) => [
    ...new Set(list.map((c) => Number(c.tvdb_id))),
  ]
  const all = idsOf(valid)
  const exact = idsOf(valid.filter((c) => Number(c.year) === row.year))
  const ids = all.length > 1 && exact.length === 1 ? exact : all
  return {
    tvdbId: ids.length === 1 ? (ids[0] as number) : null,
    ambiguous: ids.length > 1,
  }
}
