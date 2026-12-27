/** Proof that a row of `artist` is a given AnimeThemes artist. */
import type { AtArtist } from './animethemes.js'
import { nameKey } from './names.js'

export interface ArtistRow {
  id: number
  name: string
  malId: number | null
  animeIds: number[]
  titles: string[]
  /** Merged into another row: gets nothing and is nobody's candidate. */
  merged?: boolean
}

export type Match =
  | { status: 'proven'; at: number; via: 'name+work' | 'mal_id' }
  | { status: 'ambiguous' | 'disagree' | 'name-only' }

const overlaps = <T>(a: T[], b: Set<T>) => a.some((x) => b.has(x))

export const matchArtists = (
  artists: ArtistRow[],
  at: AtArtist[]
): Map<number, Match> => {
  const byName = new Map<string, Set<AtArtist>>()
  const byMal = new Map<number, Set<AtArtist>>()
  const add = <K>(map: Map<K, Set<AtArtist>>, k: K, v: AtArtist) => {
    const set = map.get(k) ?? new Set<AtArtist>()
    map.set(k, set.add(v))
  }
  for (const a of at) {
    for (const name of a.names) {
      const k = nameKey(name)
      if (k.length > 1) add(byName, k, a)
    }
    for (const id of a.malPeople) add(byMal, id, a)
  }

  const out = new Map<number, Match>()
  for (const artist of artists) {
    if (artist.merged) continue
    const candidates = [...(byName.get(nameKey(artist.name)) ?? [])]
    const anime = new Set(artist.animeIds)
    const titles = new Set(artist.titles.map(nameKey))
    const sharing = candidates.filter((c) => overlaps(c.animeIds, anime))
    const bySong = sharing.filter((c) =>
      overlaps(c.titles.map(nameKey), titles)
    )
    const hits = bySong.length ? bySong : sharing
    const mal = artist.malId
    const [hit] = hits
    if (hits.length > 1) out.set(artist.id, { status: 'ambiguous' })
    else if (hit) {
      const disagree =
        mal !== null && hit.malPeople.length > 0 && !hit.malPeople.includes(mal)
      out.set(
        artist.id,
        disagree
          ? { status: 'disagree' }
          : { status: 'proven', at: hit.id, via: 'name+work' }
      )
    } else {
      const byId = mal === null ? [] : [...(byMal.get(mal) ?? [])]
      const [only] = byId
      if (byId.length > 1) out.set(artist.id, { status: 'ambiguous' })
      else if (only)
        out.set(artist.id, { status: 'proven', at: only.id, via: 'mal_id' })
      else if (candidates.length) out.set(artist.id, { status: 'name-only' })
    }
  }
  return out
}

/** AnimeThemes id -> our rows proven to be it, only where there are several. */
export const sharedGroups = (
  matches: Map<number, Match>
): Map<number, number[]> => {
  const all = new Map<number, number[]>()
  for (const [artistId, m] of matches)
    if (m.status === 'proven')
      all.set(m.at, [...(all.get(m.at) ?? []), artistId])
  return new Map([...all].filter(([, ids]) => ids.length > 1))
}
