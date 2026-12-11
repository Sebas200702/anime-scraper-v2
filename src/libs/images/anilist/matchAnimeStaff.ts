import { nameKeys, sharesKey } from './names.js'
import type { AniStaffNode } from './types.js'

export interface OurAnimeStaff {
  staffId: number
  names: string[]
}

export interface AnimeStaffMatch {
  staffId: number
  anilistStaffId: number
  image: string | null
}

export interface AnimeStaffAmbiguity {
  staffId: number
  reason: 'multiple-name-matches' | 'shared-node'
  candidates: number[]
}

/**
 * Matches our credited staff of ONE anime with the AniList staff of the same
 * anime by normalized token-set name. A match is accepted only when it is
 * unique on both sides: one node for the staff and one staff for the node.
 */
export const matchAnimeStaff = (
  ours: OurAnimeStaff[],
  nodes: AniStaffNode[]
): { matches: AnimeStaffMatch[]; ambiguous: AnimeStaffAmbiguity[] } => {
  const nodeKeys = nodes.map((node) => ({ node, keys: nameKeys(node.names) }))
  const hitsByStaff = new Map<number, AniStaffNode[]>()
  const staffByNode = new Map<number, Set<number>>()

  for (const staff of ours) {
    const keys = nameKeys(staff.names)
    const hits = nodeKeys
      .filter((n) => sharesKey(keys, n.keys))
      .map((n) => n.node)
    if (hits.length === 0) continue
    hitsByStaff.set(staff.staffId, hits)
    for (const hit of hits) {
      const claimed = staffByNode.get(hit.id) ?? new Set<number>()
      claimed.add(staff.staffId)
      staffByNode.set(hit.id, claimed)
    }
  }

  const matches: AnimeStaffMatch[] = []
  const ambiguous: AnimeStaffAmbiguity[] = []
  for (const [staffId, hits] of hitsByStaff) {
    const ids = [...new Set(hits.map((h) => h.id))]
    if (ids.length > 1) {
      ambiguous.push({
        staffId,
        reason: 'multiple-name-matches',
        candidates: ids,
      })
      continue
    }
    const hit = hits[0]!
    if ((staffByNode.get(hit.id)?.size ?? 0) > 1) {
      ambiguous.push({ staffId, reason: 'shared-node', candidates: ids })
      continue
    }
    matches.push({ staffId, anilistStaffId: hit.id, image: hit.image })
  }
  return { matches, ambiguous }
}
