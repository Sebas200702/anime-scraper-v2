/** Kind-aware ids from public mappings, and how a used id compares to them. */
import type { OwnerKind, Provider } from './types.js'

export interface RefId {
  kind: OwnerKind
  id: number
}

export interface RefIds {
  tvdb: RefId[]
  tmdb: RefId[]
}

export interface Reference {
  byMal: Map<number, RefIds>
  /** `provider-kind-id` -> MAL ids listed under it. */
  byTitle: Map<string, number[]>
}

/** An id in use; `kind: null` when the source does not say (TMDB art). */
export interface Usage {
  provider: Provider
  kind: OwnerKind | null
  id: number
}

export type RefClass = 'confirmed' | 'contradicted' | 'unreferenced'

const ids = (value: unknown): number[] =>
  [value]
    .flat()
    .map(Number)
    .filter((id) => Number.isInteger(id) && id > 0)

/**
 * Reads untrusted `Fribb/anime-lists` JSON. Its `tvdb_id` is always a series
 * id; `themoviedb_id` is `{ tv }` or `{ movie }`.
 */
export const parseReference = (json: unknown): Reference => {
  const reference: Reference = { byMal: new Map(), byTitle: new Map() }
  for (const entry of Array.isArray(json) ? json : []) {
    const malId = Number(entry?.mal_id)
    if (!Number.isInteger(malId) || malId <= 0) continue
    const found = reference.byMal.get(malId) ?? { tvdb: [], tmdb: [] }
    for (const id of ids(entry.tvdb_id)) found.tvdb.push({ kind: 'series', id })
    for (const kind of ['tv', 'movie'] as const)
      for (const id of ids(entry.themoviedb_id?.[kind]))
        found.tmdb.push({ kind, id })
    reference.byMal.set(malId, found)
  }
  for (const [malId, found] of reference.byMal)
    for (const [provider, list] of Object.entries(found))
      for (const { kind, id } of list as RefId[]) {
        const key = `${provider}-${kind}-${id}`
        const mals = reference.byTitle.get(key) ?? []
        if (!mals.includes(malId)) mals.push(malId)
        reference.byTitle.set(key, mals)
      }
  return reference
}

/** References in order of trust; any of them can confirm. */
export const classify = (
  usage: Usage,
  references: readonly (RefIds | null | undefined)[]
): RefClass => {
  let contradicted = false
  for (const reference of references) {
    const list = reference?.[usage.provider] ?? []
    const sameKind = (ref: RefId) => !usage.kind || ref.kind === usage.kind
    if (list.some((ref) => ref.id === usage.id && sameKind(ref)))
      return 'confirmed'
    // Another id of the namespace, or this number as the other kind.
    if (list.some((ref) => sameKind(ref) || ref.id === usage.id))
      contradicted = true
  }
  return contradicted ? 'contradicted' : 'unreferenced'
}
