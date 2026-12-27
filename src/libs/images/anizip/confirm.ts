/**
 * What ani.zip offers, confirmed by the identity gate: an image by the title
 * in its URL (else by the mapping id), an id by the title it names.
 */
import type { NewMedia } from '../../../types/index.js'
import type { ArtworkGate } from '../../artworkGate/types.js'
import type { OwnerKind, Provider } from '../foreignArtwork/types.js'
import { parseArtworkUrl } from '../foreignArtwork/urls.js'
import type { ExternalIds } from './ids.js'
import type { AnizipPayload } from './parse.js'

interface Claim {
  provider: Provider
  id: number
  only?: OwnerKind
}

/** The title an image says it belongs to, or `null` when nothing names one. */
const claimOf = (
  src: string,
  mappings: AnizipPayload['mappings']
): Claim | null => {
  const ref = parseArtworkUrl(src)
  if (
    ref?.provider === 'tvdb' &&
    ref.id &&
    (ref.kind === 'series' || ref.kind === 'movie')
  )
    return { provider: 'tvdb', id: ref.id, only: ref.kind }
  const tvdb = Number(mappings?.thetvdb_id) || 0
  const tmdb = Number(mappings?.themoviedb_id) || 0
  if (ref?.provider !== 'tmdb' && tvdb) return { provider: 'tvdb', id: tvdb }
  if (ref?.provider !== 'tvdb' && tmdb) return { provider: 'tmdb', id: tmdb }
  return null
}

export const confirmImages = async (
  gate: ArtworkGate,
  malId: number,
  items: NewMedia[],
  mappings: AnizipPayload['mappings']
): Promise<{ items: NewMedia[]; rejected: number }> => {
  const verdicts = new Map<string, ReturnType<ArtworkGate['resolve']>>()
  const confirmed = async (src: string) => {
    const claim = claimOf(src, mappings)
    if (!claim) {
      console.warn(`artwork rejected: MAL ${malId}, no title for ${src}`)
      return false
    }
    const key = `${claim.provider}-${claim.only}-${claim.id}`
    let verdict = verdicts.get(key)
    if (!verdict) {
      verdict = gate.resolve(malId, claim.provider, claim.id, claim.only)
      verdicts.set(key, verdict)
    }
    const result = await verdict
    if (!result.ok) return false
    // A TMDB URL names no title: the confirmed one must list the file.
    const ref = parseArtworkUrl(src)
    if (ref?.provider !== 'tmdb') return true
    const listed = !!result.owner.files?.includes(ref.path)
    if (!listed)
      console.warn(`artwork rejected: MAL ${malId}, unlisted file ${src}`)
    return listed
  }
  const kept: NewMedia[] = []
  for (const item of items) if (await confirmed(item.src)) kept.push(item)
  return { items: kept, rejected: items.length - kept.length }
}

export const confirmIds = async (
  gate: ArtworkGate,
  malId: number,
  ids: ExternalIds
): Promise<ExternalIds> => {
  const confirmed = async (provider: Provider, id: number | null) =>
    id && (await gate.resolve(malId, provider, id)).ok ? id : null
  return {
    tvdbId: await confirmed('tvdb', ids.tvdbId),
    tmdbId: await confirmed('tmdb', ids.tmdbId),
  }
}
