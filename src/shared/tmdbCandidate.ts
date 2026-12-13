/** Normaliza títulos para comparar entre MAL y TMDB. */
export const normTitle = (value: string | null | undefined): string =>
  (value ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9぀-ヿ一-龯]+/g, '')

export interface TmdbCandidate {
  name: string
  originalName: string
  firstAirDate: string | null
  mediaType: 'tv' | 'movie' | null
  isAnimation: boolean
}

export interface TmdbCandidateRow {
  title: string | null
  title_english?: string | null
  year: number | null
  type: string | null
}

/**
 * Acepta un candidato de TMDB para una fila de MAL: tiene que ser animación
 * (evita adaptaciones de acción real con el mismo título), del mismo tipo, con
 * el mismo título (o el original) y un año a ±1.
 */
export const isAcceptableTmdbCandidate = (
  candidate: TmdbCandidate,
  row: TmdbCandidateRow
): boolean => {
  if (!candidate.isAnimation) return false
  const typeOk =
    !candidate.mediaType ||
    (row.type === 'Movie'
      ? candidate.mediaType === 'movie'
      : candidate.mediaType === 'tv')
  if (!typeOk) return false
  const target = normTitle(row.title_english || row.title)
  const namesMatch =
    normTitle(candidate.name) === target ||
    normTitle(candidate.originalName) === target
  if (!row.year || !candidate.firstAirDate) return namesMatch
  const year = Number(candidate.firstAirDate.slice(0, 4))
  return Math.abs(year - row.year) <= 1 && namesMatch
}
