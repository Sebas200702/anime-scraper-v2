import type { Entity, RawFacts } from '../../types/wikidataFacts.js'

export type Match<T = RawFacts> =
  | { kind: 'match'; facts: T; anilistOnly?: boolean }
  | { kind: 'none' | 'ambiguous' | 'conflict' }

/**
 * Exact id only: each id must point to one item, and both ids (when both
 * resolve) to the same one.
 */
export const matchEntity = <T = RawFacts>(
  entity: Pick<Entity, 'malId' | 'anilistId'>,
  byMal: Map<number, Map<string, T>>,
  byAnilist: Map<number, Map<string, T>>
): Match<T> => {
  const found = [
    entity.malId === null ? undefined : byMal.get(entity.malId),
    entity.anilistId === null ? undefined : byAnilist.get(entity.anilistId),
  ].filter((items) => items !== undefined)
  if (found.some((items) => items.size > 1)) return { kind: 'ambiguous' }
  const [first, second] = found.map((items) => [...items.entries()][0])
  if (!first) return { kind: 'none' }
  if (second && second[0] !== first[0]) return { kind: 'conflict' }
  const anilistOnly = entity.malId === null || !byMal.has(entity.malId)
  return { kind: 'match', facts: first[1], anilistOnly }
}
