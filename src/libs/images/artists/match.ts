/** Proof that a row of `artist` is a given AnimeThemes artist. */
import type { AtArtist } from './animethemes.js'
import { nameKey } from './names.js'

export interface ArtistRow {
  id: number
  name: string
  malId: number | null
  animeIds: number[]
  titles: string[]
  /** The rest is set on the kept row of a merge group (`merged.ts`). */
  hidden?: number[]
  aliases?: string[]
  hiddenMalIds?: number[]
  /** AnimeThemes ids already stored on the kept and the hidden rows. */
  ownAt?: number | null
  hiddenAt?: number[]
}

export type Match =
  | { status: 'proven'; at: number; via: 'name+work' | 'mal_id' | 'stored' }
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
    const names = [artist.name, ...(artist.aliases ?? [])]
    const candidates = [
      ...new Set(names.flatMap((n) => [...(byName.get(nameKey(n)) ?? [])])),
    ]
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
      const ours = [mal, ...(artist.hiddenMalIds ?? [])].filter(
        (x) => x !== null
      )
      const disagree =
        ours.length > 0 &&
        hit.malPeople.length > 0 &&
        !ours.some((x) => hit.malPeople.includes(x))
      out.set(
        artist.id,
        disagree
          ? { status: 'disagree' }
          : { status: 'proven', at: hit.id, via: 'name+work' }
      )
    } else {
      const byId = [
        ...new Set(
          [mal, ...(artist.hiddenMalIds ?? [])].flatMap((x) =>
            x === null ? [] : [...(byMal.get(x) ?? [])]
          )
        ),
      ]
      const [only] = byId
      if (byId.length > 1) out.set(artist.id, { status: 'ambiguous' })
      else if (only)
        out.set(artist.id, { status: 'proven', at: only.id, via: 'mal_id' })
      else if (candidates.length) out.set(artist.id, { status: 'name-only' })
    }
  }
  applyStored(out, artists)
  return out
}

/** An id stored on a hidden row proves, or contradicts, the kept row. */
const applyStored = (out: Map<number, Match>, artists: ArtistRow[]) => {
  for (const artist of artists) {
    const [stored, ...others] = artist.hiddenAt ?? []
    if (stored === undefined || artist.ownAt != null) continue
    const m = out.get(artist.id)
    if (others.length || (m?.status === 'proven' && m.at !== stored))
      out.set(artist.id, { status: 'disagree' })
    else if (m?.status !== 'proven')
      out.set(artist.id, { status: 'proven', at: stored, via: 'stored' })
  }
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
