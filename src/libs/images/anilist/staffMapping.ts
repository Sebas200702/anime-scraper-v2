/** Aggregates per-work evidence into confident staff -> AniList staff ids. */

export interface MappingEvidence {
  staffId: number
  anilistStaffId: number
  image: string | null
  /** Character id (voice route) or anime AniList id (staff route). */
  work: number
  rule: string
}

export interface WorkAmbiguity {
  staffId: number
  work: number
  reason: string
  candidates: number[]
}

export interface AcceptedMapping {
  staffId: number
  anilistStaffId: number
  image: string | null
  works: number
  confidence: 'high' | 'medium'
}

export interface AmbiguousMapping {
  staffId: number
  reason: string
  candidates: number[]
}

export class StaffMappingBook {
  private readonly evidence = new Map<number, MappingEvidence[]>()
  private readonly ambiguity = new Map<number, WorkAmbiguity[]>()

  addMatch(item: MappingEvidence): void {
    const list = this.evidence.get(item.staffId) ?? []
    list.push(item)
    this.evidence.set(item.staffId, list)
  }

  addAmbiguity(item: WorkAmbiguity): void {
    const list = this.ambiguity.get(item.staffId) ?? []
    list.push(item)
    this.ambiguity.set(item.staffId, list)
  }

  /** Staff already confidently mapped by evidence collected so far. */
  hasEvidence(staffId: number): boolean {
    return this.evidence.has(staffId)
  }

  resolve(): { accepted: AcceptedMapping[]; ambiguous: AmbiguousMapping[] } {
    const accepted: AcceptedMapping[] = []
    const ambiguous: AmbiguousMapping[] = []
    const candidateByStaff = new Map<number, number>()

    for (const [staffId, list] of this.evidence) {
      const ids = [...new Set(list.map((e) => e.anilistStaffId))]
      if (ids.length > 1) {
        ambiguous.push({ staffId, reason: 'conflicting-ids', candidates: ids })
        continue
      }
      candidateByStaff.set(staffId, ids[0]!)
    }

    const owners = new Map<number, number[]>()
    for (const [staffId, anilistId] of candidateByStaff) {
      owners.set(anilistId, [...(owners.get(anilistId) ?? []), staffId])
    }

    for (const [staffId, anilistId] of candidateByStaff) {
      if ((owners.get(anilistId)?.length ?? 0) > 1) {
        ambiguous.push({
          staffId,
          reason: 'shared-anilist-id',
          candidates: [anilistId],
        })
        continue
      }
      const list = this.evidence.get(staffId)!
      const works = new Set(list.map((e) => e.work)).size
      accepted.push({
        staffId,
        anilistStaffId: anilistId,
        image: list.find((e) => e.image)?.image ?? null,
        works,
        confidence: works >= 2 ? 'high' : 'medium',
      })
    }

    for (const [staffId, list] of this.ambiguity) {
      if (this.evidence.has(staffId)) continue
      const candidates = [...new Set(list.flatMap((a) => a.candidates))]
      ambiguous.push({ staffId, reason: list[0]!.reason, candidates })
    }

    accepted.sort((a, b) => a.staffId - b.staffId)
    ambiguous.sort((a, b) => a.staffId - b.staffId)
    return { accepted, ambiguous }
  }
}
