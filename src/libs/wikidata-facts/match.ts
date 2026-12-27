import type { Entity, RawFacts } from '../../types/wikidataFacts.js'
import type { ItemsById } from './parse.js'

export type Match =
  | { kind: 'match'; facts: RawFacts; anilistOnly?: boolean }
  | { kind: 'none' | 'ambiguous' | 'conflict' }

/**
 * Exact id only: each id must point to one item, and both ids (when both
 * resolve) to the same one.
 */
export const matchEntity = (
  entity: Entity,
  byMal: ItemsById,
  byAnilist: ItemsById
): Match => {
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
