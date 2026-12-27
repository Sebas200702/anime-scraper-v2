/** What to do with a stored number the audit judged foreign. */
import type { IdKind } from './types.js'

export interface IdEvidence {
  /** The same number in the other kind is the anime (match or franchise). */
  otherKindFits: boolean
  replacement: {
    id: number
    kind: IdKind
    /** A public mapping lists it. */
    referenced: boolean
    /** Its title is the anime or its franchise. */
    fits: boolean
  } | null
}

export type IdDecision =
  | { action: 'keep' }
  | { action: 'null' }
  | { action: 'replace'; id: number; kind: IdKind }

export const decideId = ({
  otherKindFits,
  replacement,
}: IdEvidence): IdDecision => {
  if (otherKindFits) return { action: 'keep' }
  if (replacement?.referenced && replacement.fits)
    return { action: 'replace', id: replacement.id, kind: replacement.kind }
  return { action: 'null' }
}
