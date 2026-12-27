/** Which provider title owns each stored image of one anime. */
import type { Catalogue, MediaRow } from './data.js'
import { type OwnerRecord, ownerKey, readOwner } from './ownerCache.js'
import { type ArtworkRef, parseArtworkUrl } from './urls.js'

export interface OwnedRows {
  /** Owner key -> rows. */
  owned: Map<string, MediaRow[]>
  unattributed: MediaRow[]
}

const storedTvdbKeys = (catalogue: Catalogue, malId: number): string[] => {
  const id = catalogue.stored.get(malId)?.tvdb
  if (!id) return []
  const series = ownerKey('tvdb', 'series', id)
  return catalogue.anime.get(malId)?.type === 'Movie'
    ? [ownerKey('tvdb', 'movie', id), series]
    : [series]
}

/** TVDB titles that must be fetched before attribution. */
export const tvdbKeys = (catalogue: Catalogue, malId: number): string[] => {
  const keys = storedTvdbKeys(catalogue, malId)
  for (const row of catalogue.media.get(malId) ?? []) {
    const ref = parseArtworkUrl(row.src)
    if (ref?.provider !== 'tvdb' || !ref.id) continue
    if (ref.kind === 'movie') keys.push(ownerKey('tvdb', 'movie', ref.id))
    if (ref.kind === 'series' || ref.kind === 'guess')
      keys.push(ownerKey('tvdb', 'series', ref.id))
  }
  return keys
}

/** TMDB ids that may own the art: stored, queued or linked by TVDB. */
export const tmdbIds = async (
  catalogue: Catalogue,
  malId: number
): Promise<number[]> => {
  const ids = new Set([
    ...(catalogue.taskTmdb.get(malId) ?? []),
    ...(catalogue.tracedTmdb?.get(malId) ?? []),
  ])
  const stored = catalogue.stored.get(malId)?.tmdb
  if (stored) ids.add(stored)
  if (catalogue.media.get(malId)?.some((row) => row.source === 'tmdb'))
    for (const key of tvdbKeys(catalogue, malId)) {
      const linked = (await readOwner(key))?.owner?.links.tmdb
      if (linked) ids.add(linked)
    }
  return [...ids]
}

export const attribute = async (
  catalogue: Catalogue,
  malId: number
): Promise<OwnedRows> => {
  const candidates = new Map<string, OwnerRecord>()
  const tmdbKeys = (await tmdbIds(catalogue, malId)).flatMap((id) => [
    ownerKey('tmdb', 'tv', id),
    ownerKey('tmdb', 'movie', id),
  ])
  for (const key of [...tvdbKeys(catalogue, malId), ...tmdbKeys]) {
    const record = await readOwner(key)
    if (record?.owner) candidates.set(key, record)
  }
  const files = new Map<string, string>()
  const seasons = new Map<number, string>()
  for (const [key, record] of candidates) {
    for (const file of record.files) files.set(`${key[1]}:${file}`, key)
    for (const id of record.seasonIds ?? []) seasons.set(id, key)
  }
  const ownerOf = (ref: ArtworkRef): string | null => {
    if (ref.provider === 'tmdb') return files.get(`m:${ref.path}`) ?? null
    if (ref.id && (ref.kind === 'movie' || ref.kind === 'series'))
      return ownerKey('tvdb', ref.kind, ref.id)
    if (ref.kind === 'season') return seasons.get(ref.id ?? 0) ?? null
    return files.get(`v:${ref.path}`) ?? null
  }
  const result: OwnedRows = { owned: new Map(), unattributed: [] }
  for (const row of catalogue.media.get(malId) ?? []) {
    const ref = parseArtworkUrl(row.src)
    const key = ref && ownerOf(ref)
    if (!key || !candidates.has(key)) result.unattributed.push(row)
    else result.owned.set(key, [...(result.owned.get(key) ?? []), row])
  }
  return result
}
