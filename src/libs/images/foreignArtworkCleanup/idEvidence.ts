/** Owner checks behind each id decision (provider lookups are cached). */
import { type Catalogue, relatedAnime } from '../foreignArtwork/data.js'
import { judge } from '../foreignArtwork/identity.js'
import {
  fetchMissing,
  ownerKey,
  readOwner,
} from '../foreignArtwork/ownerCache.js'
import type { Entry } from '../foreignArtwork/report.js'
import { TMDB_CONCURRENCY, loadTmdbOwner } from '../foreignArtwork/tmdbOwner.js'
import { TVDB_CONCURRENCY, loadTvdbOwner } from '../foreignArtwork/tvdbOwner.js'
import { decideId } from './ids.js'
import type { IdChange, IdKind, IdProvider } from './types.js'

const REFERENCES = ['fribb', 'wikidata', 'anizip']
const KINDS = { tvdb: ['series', 'movie'], tmdb: ['tv', 'movie'] } as const

const parse = (key: string) => {
  const [provider, kind, id] = key.split('-')
  return {
    provider: provider as IdProvider,
    kind: kind as IdKind,
    id: Number(id),
  }
}
const fine = (verdict: string) => verdict === 'match' || verdict === 'franchise'

export const decideIds = async (catalogue: Catalogue, entries: Entry[]) => {
  const foreign = entries.filter((e) => e.verdict === 'foreign' && e.ownerId)
  const otherKeys = (e: Entry) => {
    const { provider, kind, id } = parse(e.ownerKey)
    return KINDS[provider]
      .filter((k) => k !== kind)
      .map((k) => ownerKey(provider, k, id))
  }
  const wanted = foreign.flatMap((e) =>
    e.storedId
      ? [...otherKeys(e), ...(e.replacement ? [e.replacement] : [])]
      : otherKeys(e)
  )
  await fetchMissing(
    wanted.filter((key) => key.startsWith('tvdb-')),
    loadTvdbOwner,
    TVDB_CONCURRENCY
  )
  await fetchMissing(
    wanted.filter((key) => key.startsWith('tmdb-')),
    loadTmdbOwner,
    TMDB_CONCURRENCY
  )
  const fits = async (malId: number, key: string) => {
    const anime = catalogue.anime.get(malId)
    const owner = (await readOwner(key))?.owner
    if (!anime || !owner) return false
    return fine(judge(anime, owner, relatedAnime(catalogue, malId)).verdict)
  }
  const changes = new Map<string, IdChange>()
  const kept: { malId: number; key: string }[] = []
  for (const entry of foreign) {
    const { provider, id } = parse(entry.ownerKey)
    const slot = `${entry.malId}-${provider}-${id}`
    if (changes.has(slot)) continue
    const mine = entries.filter((e) => e.malId === entry.malId)
    let otherKindFits = mine.some((e) => {
      if (!e.ownerId || !fine(e.verdict)) return false
      const other = parse(e.ownerKey)
      return other.provider === provider && other.id === id
    })
    for (const key of otherKeys(entry))
      otherKindFits ||= await fits(entry.malId, key)
    const next = entry.storedId ? entry.replacement : null
    const decision = decideId({
      otherKindFits,
      replacement: next
        ? {
            id: parse(next).id,
            kind: parse(next).kind,
            referenced:
              REFERENCES.includes(entry.replacementSource ?? '') ||
              mine.some(
                (e) => e.ownerKey === next && e.refClass === 'confirmed'
              ),
            fits: await fits(entry.malId, next),
          }
        : null,
    })
    if (decision.action === 'keep') {
      kept.push({ malId: entry.malId, key: entry.ownerKey })
      continue
    }
    const replaced = decision.action === 'replace' ? decision : null
    changes.set(slot, {
      animeId: entry.malId,
      provider,
      oldId: id,
      newId: replaced?.id ?? null,
      newKind: replaced?.kind ?? null,
      stored: entry.storedId,
    })
  }
  return { changes: [...changes.values()], kept }
}
