import { titleKey, trackArtistKeys } from './normalize.js'
import type {
  GroupKind,
  GroupingResult,
  MergeGroup,
  TrackRow,
} from './types.js'

/** Más pistas que esto en un grupo huele a falso positivo: se reporta. */
export const MAX_GROUP_SIZE = 6
/** Títulos normalizados más cortos que esto no son una clave fiable. */
export const MIN_TITLE_KEY_LENGTH = 2

const richness = (t: TrackRow): number => t.media + t.streams + t.versions

/** Más media + streams + versiones; empate: el id menor. */
export const pickSurvivor = (tracks: TrackRow[]): TrackRow => {
  const [best] = [...tracks].sort(
    (a, b) => richness(b) - richness(a) || a.id - b.id
  )
  if (!best) throw new Error('pickSurvivor needs at least one track')
  return best
}

const classify = (tracks: TrackRow[]): GroupKind => {
  const seen = new Set<number>()
  for (const track of tracks) {
    for (const animeId of new Set(track.animeIds)) {
      if (seen.has(animeId)) return 'same-anime'
      seen.add(animeId)
    }
  }
  return 'cross-anime'
}

/** Componentes conexos: dos pistas se unen si comparten un artista. */
const byArtistOverlap = (
  tracks: { track: TrackRow; keys: string[] }[]
): TrackRow[][] => {
  const parent = tracks.map((_, i) => i)
  const find = (i: number): number => {
    let root = i
    while (parent[root] !== root) root = parent[root] ?? root
    parent[i] = root
    return root
  }
  const owner = new Map<string, number>()
  tracks.forEach(({ keys }, i) => {
    for (const key of keys) {
      const seen = owner.get(key)
      if (seen === undefined) owner.set(key, i)
      else parent[find(i)] = find(seen)
    }
  })
  const components = new Map<number, TrackRow[]>()
  tracks.forEach(({ track }, i) => {
    const root = find(i)
    components.set(root, [...(components.get(root) ?? []), track])
  })
  return [...components.values()].filter((c) => c.length > 1)
}

/** Agrupa por (título normalizado, tipo) y solapamiento de artista. */
export const buildGroups = (rows: TrackRow[]): GroupingResult => {
  const buckets = new Map<string, { track: TrackRow; keys: string[] }[]>()
  for (const track of rows) {
    const key = titleKey(track.title)
    if (key.length < MIN_TITLE_KEY_LENGTH) continue
    const keys = trackArtistKeys(track.artists)
    if (keys.length === 0) continue
    const bucket = `${track.type}\u0000${key}`
    buckets.set(bucket, [...(buckets.get(bucket) ?? []), { track, keys }])
  }
  const groups: MergeGroup[] = []
  const suspicious: MergeGroup[] = []
  for (const bucket of buckets.values()) {
    for (const members of byArtistOverlap(bucket)) {
      const tracks = [...members].sort((a, b) => a.id - b.id)
      const group: MergeGroup = {
        kind: classify(tracks),
        survivor: pickSurvivor(tracks).id,
        tracks,
      }
      ;(tracks.length > MAX_GROUP_SIZE ? suspicious : groups).push(group)
    }
  }
  const byFirstId = (a: MergeGroup, b: MergeGroup) =>
    (a.tracks[0]?.id ?? 0) - (b.tracks[0]?.id ?? 0)
  return {
    groups: groups.sort(byFirstId),
    suspicious: suspicious.sort(byFirstId),
  }
}
