/** Counts and lists a run leaves for review; nothing here is written to the DB. */
import type { AtArtist } from './animethemes.js'
import type { LinkPlan, StaffRow } from './link.js'
import { type ArtistRow, type Match, sharedGroups } from './match.js'

const count = <T>(items: T[], key: (item: T) => string) => {
  const out: Record<string, number> = {}
  for (const item of items) out[key(item)] = (out[key(item)] ?? 0) + 1
  return out
}

export const buildReport = (input: {
  artists: ArtistRow[]
  staff: StaffRow[]
  matches: Map<number, Match>
  at: AtArtist[]
  plan: LinkPlan
  stored: Set<string>
}) => {
  const { artists, staff, matches, at, plan, stored } = input
  const names = new Map(artists.map((a) => [a.id, a.name]))
  const people = new Map(staff.map((s) => [s.malId, s]))
  const covers = new Set(at.filter((a) => a.image).map((a) => a.id))
  const hasOwnImage = new Set([...stored].map((k) => Number(k.split('|')[0])))
  for (const [artistId, m] of matches)
    if (m.status === 'proven' && covers.has(m.at)) hasOwnImage.add(artistId)

  const left = new Set(
    plan.skipped
      .filter((s) => people.get(s.malId)?.hasImage)
      .map((s) => s.artistId)
      .filter((id) => !hasOwnImage.has(id))
  )
  return {
    artists: artists.length,
    animethemesArtists: at.length,
    matches: count([...matches.values()], (m) =>
      m.status === 'proven' ? `proven:${m.via}` : m.status
    ),
    linksPlanned: plan.links.length,
    linksWithStaffImage: plan.links.filter((l) => people.get(l.malId)?.hasImage)
      .length,
    skippedByReason: count(plan.skipped, (s) => s.reason),
    leftWithoutPicture: left.size,
    review: plan.review.map((r) => ({
      ...r,
      staff: people.get(r.malId)?.names[0],
    })),
    duplicateArtists: [...sharedGroups(matches)].map(([id, ids]) => ({
      animethemesId: id,
      artists: ids.map((artistId) => ({ artistId, name: names.get(artistId) })),
    })),
    skipped: plan.skipped,
  }
}
