import type { RefClass } from './reference.js'
import type { Judgement } from './types.js'

export type Level = 'legitimate' | 'proven' | 'suspected' | 'unknown'

/**
 * How sure the keyless audit is that art is foreign.
 *
 * @param judgements - One per possible owner; `null` when it is unidentified
 * @param strangers - Unrelated anime of our DB using the same id
 */
export const levelOf = (
  refClass: RefClass,
  judgements: readonly (Judgement | null)[],
  strangers: number
): Level => {
  const known = judgements.filter((j): j is Judgement => !!j)
  const fine = known.some(
    (j) => j.verdict === 'match' || j.verdict === 'franchise'
  )
  if (refClass === 'confirmed' || fine) return 'legitimate'
  if (known.some((j) => j.verdict === 'foreign')) {
    const all =
      known.length === judgements.length &&
      known.every((j) => j.verdict === 'foreign')
    return all ? 'proven' : 'suspected'
  }
  if (refClass === 'contradicted' || strangers > 0 || known.length > 0)
    return 'suspected'
  return 'unknown'
}
