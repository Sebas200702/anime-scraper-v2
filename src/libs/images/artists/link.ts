/**
 * Plan for `artist.mal_id`: exact name plus shared anime, unique on both
 * sides. A wrong link changes who the page says the person is, so every doubt
 * skips the row.
 */
import type { AtArtist } from './animethemes.js'
import { type ArtistRow, type Match, sharedGroups } from './match.js'
import { artistKind, nameKey, nameTokens } from './names.js'

export interface StaffRow {
  malId: number
  names: string[]
  anilistId: number | null
  animeIds: number[]
  hasImage: boolean
}

export type SkipReason =
  | 'several-staff'
  | 'several-artists'
  | 'mal-held'
  | 'at-group'
  | 'disagree'
  | 'mal-on-hidden'

export interface LinkPlan {
  links: { artistId: number; malId: number }[]
  review: { artistId: number; malId: number; name: string }[]
  skipped: { artistId: number; malId: number; reason: SkipReason }[]
}

export const planStaffLinks = (
  artists: ArtistRow[],
  staff: StaffRow[],
  matches: Map<number, Match>,
  at: AtArtist[],
  /** mal_ids held by any row, hidden and broken ones included. */
  taken: number[] = []
): LinkPlan => {
  const byName = new Map<string, Set<StaffRow>>()
  for (const person of staff)
    for (const name of person.names) {
      const k = nameKey(name)
      if (k.length < 2) continue
      byName.set(k, (byName.get(k) ?? new Set<StaffRow>()).add(person))
    }
  const candidates = new Map<number, StaffRow[]>()
  const claims = new Map<number, number>()
  for (const artist of artists) {
    const kind = artistKind(artist.name)
    if (kind !== 'single') continue
    const anime = new Set(artist.animeIds)
    const named = [artist.name, ...(artist.aliases ?? [])].flatMap((n) => [
      ...(byName.get(nameKey(n)) ?? []),
    ])
    const hits = [...new Set(named)].filter((s) =>
      s.animeIds.some((id) => anime.has(id))
    )
    if (!hits.length) continue
    candidates.set(artist.id, hits)
    for (const s of hits) claims.set(s.malId, (claims.get(s.malId) ?? 0) + 1)
  }

  const held = new Set([
    ...taken,
    ...artists.flatMap((a) => [a.malId, ...(a.hiddenMalIds ?? [])]),
  ])
  const grouped = new Set([...sharedGroups(matches).values()].flat())
  const atById = new Map(at.map((a) => [a.id, a]))
  const plan: LinkPlan = { links: [], review: [], skipped: [] }
  for (const artist of artists) {
    const hits = candidates.get(artist.id)
    if (!hits || artist.malId !== null) continue
    const [person] = hits
    if (!person) continue
    const { malId } = person
    const skip = (reason: SkipReason) =>
      plan.skipped.push({ artistId: artist.id, malId, reason })
    const m = matches.get(artist.id)
    const theirs = m?.status === 'proven' ? atById.get(m.at) : undefined
    const malProof = theirs?.malPeople.includes(malId) ?? false
    const alProof =
      person.anilistId !== null &&
      (theirs?.anilist.includes(person.anilistId) ?? false)
    const otherMal = !!theirs?.malPeople.length && !malProof
    const otherAl =
      person.anilistId !== null && !!theirs?.anilist.length && !alProof
    if (hits.length > 1) skip('several-staff')
    else if (artist.hiddenMalIds?.length)
      skip(artist.hiddenMalIds.includes(malId) ? 'mal-on-hidden' : 'disagree')
    else if (held.has(malId)) skip('mal-held')
    else if (grouped.has(artist.id)) skip('at-group')
    else if ((claims.get(malId) ?? 0) > 1) skip('several-artists')
    else if (m?.status === 'disagree' || otherMal || (otherAl && !malProof))
      skip('disagree')
    else {
      const shared = new Set(
        person.animeIds.filter((id) => artist.animeIds.includes(id))
      )
      const oneWord = nameTokens(artist.name).length < 2
      if (oneWord && shared.size < 2 && !malProof && !alProof)
        plan.review.push({ artistId: artist.id, malId, name: artist.name })
      else plan.links.push({ artistId: artist.id, malId })
    }
  }
  return plan
}
