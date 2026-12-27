/** A fact with the text that gave it: the text decides if it is news. */
export type ClaimKind =
  | 'cast'
  | 'staff'
  | 'studio'
  | 'songs'
  | 'streaming'
  | 'dated'
  | 'trailerUrl'

export interface Claim {
  kind: ClaimKind
  /** As stored in `news_signal.facts`. */
  value: string
  /** The sentence, or the line that introduces its list. In memory only. */
  from: string
  /** Where the fact stands in `from`. */
  at: number
}

/** A fact of a list stands after the line that introduces it. */
export const listed = (
  kind: ClaimKind,
  value: string,
  intro: string
): Claim => ({ kind, value, from: intro, at: intro.length })
