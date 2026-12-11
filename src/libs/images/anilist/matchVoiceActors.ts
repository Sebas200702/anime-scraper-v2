import { languageKey, nameKeys, sharesKey } from './names.js'
import type { AniVoiceActor } from './types.js'

/** One `character_voice_actor` row of ours plus every spelling of the staff. */
export interface OurVoiceRole {
  characterId: number
  staffId: number
  language: string
  names: string[]
}

export interface VaMatch {
  staffId: number
  anilistStaffId: number
  characterId: number
  image: string | null
  rule: 'name' | 'unique-language'
}

export interface VaAmbiguity {
  staffId: number
  characterId: number
  reason: 'multiple-name-matches' | 'no-name-match'
  candidates: number[]
}

const unique = <T>(items: T[]): T[] => [...new Set(items)]

/**
 * Pairs our voice roles of ONE character with the AniList voice actors of that
 * character, by language. A role is accepted only when:
 *  - exactly one candidate of its language shares a normalized name with the
 *    staff (name or `staff_alternative_name`), or
 *  - no candidate matches by name but there is exactly one candidate for that
 *    language AND exactly one of our staff for that (character, language).
 * Anything else with candidates present is reported as ambiguous.
 */
export const pairVoiceActors = (
  roles: OurVoiceRole[],
  candidates: AniVoiceActor[]
): { matches: VaMatch[]; ambiguous: VaAmbiguity[] } => {
  const matches: VaMatch[] = []
  const ambiguous: VaAmbiguity[] = []

  for (const role of roles) {
    const language = languageKey(role.language)
    const pool = candidates.filter((c) => languageKey(c.language) === language)
    if (pool.length === 0) continue

    const roleKeys = nameKeys(role.names)
    const named = pool.filter((c) => sharesKey(roleKeys, nameKeys(c.names)))
    const namedIds = unique(named.map((c) => c.id))
    const base = { staffId: role.staffId, characterId: role.characterId }

    if (namedIds.length === 1) {
      const hit = named[0]!
      matches.push({
        ...base,
        anilistStaffId: hit.id,
        image: hit.image,
        rule: 'name',
      })
      continue
    }
    if (namedIds.length > 1) {
      ambiguous.push({
        ...base,
        reason: 'multiple-name-matches',
        candidates: namedIds,
      })
      continue
    }

    const ourStaff = unique(
      roles
        .filter((r) => languageKey(r.language) === language)
        .map((r) => r.staffId)
    )
    const poolIds = unique(pool.map((c) => c.id))
    if (poolIds.length === 1 && ourStaff.length === 1) {
      const hit = pool[0]!
      matches.push({
        ...base,
        anilistStaffId: hit.id,
        image: hit.image,
        rule: 'unique-language',
      })
      continue
    }
    ambiguous.push({ ...base, reason: 'no-name-match', candidates: poolIds })
  }
  return { matches, ambiguous }
}
