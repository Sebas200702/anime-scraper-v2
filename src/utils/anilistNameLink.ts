/**
 * A one-word name ("Rider") says little, so it links only when it is unique
 * in the cast on both sides, alternative names included, and no known field
 * contradicts the link. Longer names are not judged here.
 */
import type { CastCandidate, CastMember } from './anilistCast.js'
import { characterNameKeys, normalizeCharacterName } from './characterName.js'

const GENDERS = new Set(['male', 'female', 'non-binary'])

const gender = (value: string | null | undefined): string | null => {
  const lower = value?.toLowerCase() ?? ''
  return GENDERS.has(lower) ? lower : null
}

const native = (value: string | null | undefined): string | null =>
  value?.normalize('NFKC').replace(/[\s・=.,]/g, '') || null

const differ = (a: string | null, b: string | null): boolean =>
  a !== null && b !== null && a !== b

export const acceptsNameLink = (
  candidate: CastCandidate,
  member: CastMember,
  candidates: readonly CastCandidate[],
  cast: readonly CastMember[]
): boolean => {
  const key = normalizeCharacterName(member.name)
  if (!key || key.includes(' ')) return true
  const carries = (name: string | null, others?: readonly (string | null)[]) =>
    characterNameKeys(name, others).includes(key)
  const theirs = candidates.filter((c) => carries(c.name, c.alternativeNames))
  const ours = new Set(
    cast.filter((m) => carries(m.name, m.otherNames)).map((m) => m.characterId)
  )
  const known = member.knownAnilistIds ?? []
  return (
    theirs.length === 1 &&
    ours.size === 1 &&
    !differ(gender(candidate.gender), gender(member.gender)) &&
    !differ(native(candidate.nativeName), native(member.nativeName)) &&
    (known.length === 0 || known.includes(candidate.anilistId))
  )
}
