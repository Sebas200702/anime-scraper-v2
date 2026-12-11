/**
 * Name-based matching is the weakest identity proof we have, so the filter is
 * strict: BOTH the normalized title and the normalized artist must reach
 * `MIN_SIMILARITY` (normalized Levenshtein ratio: 1 - distance / longer length).
 */
export const MIN_SIMILARITY = 0.85

export const normalizeName = (value: string): string =>
  value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

const levenshtein = (a: string, b: string): number => {
  if (a === b) return 0
  if (a.length === 0) return b.length
  if (b.length === 0) return a.length
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        (previous[j] as number) + 1,
        (current[j - 1] as number) + 1,
        (previous[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1)
      )
    }
    previous = current
  }
  return previous[b.length] as number
}

/** 1 = identical after normalization, 0 = nothing in common. */
export const similarity = (a: string, b: string): number => {
  const x = normalizeName(a)
  const y = normalizeName(b)
  if (x.length === 0 || y.length === 0) return 0
  return 1 - levenshtein(x, y) / Math.max(x.length, y.length)
}

export interface Candidate {
  title: string
  artist: string
}

export interface MatchScore {
  title: number
  artist: number
}

/** Best artist score across all known names of the track's artists. */
export const scoreCandidate = (
  candidate: Candidate,
  track: { title: string; artists: string[] }
): MatchScore => ({
  title: similarity(candidate.title, track.title),
  artist: Math.max(
    0,
    ...track.artists.map((name) => similarity(candidate.artist, name))
  ),
})

export const passes = (score: MatchScore): boolean =>
  score.title >= MIN_SIMILARITY && score.artist >= MIN_SIMILARITY

export type Decision<T extends Candidate> =
  | { kind: 'accept'; candidate: T; score: MatchScore }
  | { kind: 'none' }
  | { kind: 'ambiguous' }

/**
 * Accepts the best candidate that passes both thresholds. Passing candidates
 * by different artists (after normalization) are ambiguous: skipped, reported.
 * The same song re-released on several albums is not ambiguous.
 */
export const decide = <T extends Candidate>(
  candidates: T[],
  track: { title: string; artists: string[] }
): Decision<T> => {
  const scored = candidates
    .map((candidate) => ({
      candidate,
      score: scoreCandidate(candidate, track),
    }))
    .filter(({ score }) => passes(score))
  if (scored.length === 0) return { kind: 'none' }
  const artists = new Set(scored.map((s) => normalizeName(s.candidate.artist)))
  if (artists.size > 1) return { kind: 'ambiguous' }
  const best = scored.reduce((a, b) =>
    b.score.title + b.score.artist > a.score.title + a.score.artist ? b : a
  )
  return { kind: 'accept', ...best }
}
