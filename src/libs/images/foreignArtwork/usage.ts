/** The ids one anime uses, read without any provider call. */
import type { Catalogue, MediaRow } from './data.js'
import type { Usage } from './reference.js'
import type { OwnerKind } from './types.js'
import { parseArtworkUrl } from './urls.js'

export interface Used extends Usage {
  rows: MediaRow[]
  storedId: boolean
}

export const kindsOf = (usage: Usage): OwnerKind[] =>
  usage.kind
    ? [usage.kind]
    : [usage.provider === 'tvdb' ? 'series' : 'tv', 'movie']

export const usagesOf = (catalogue: Catalogue, malId: number) => {
  const stored = catalogue.stored.get(malId)
  const queued = new Set(catalogue.taskTmdb.get(malId) ?? [])
  if (stored?.tmdb) queued.add(stored.tmdb)
  const used = new Map<string, Used>()
  const unattributed: MediaRow[] = []
  const add = (
    provider: Usage['provider'],
    kind: OwnerKind | null,
    id: number,
    row?: MediaRow
  ) => {
    const key = `${provider}-${kind ?? 'any'}-${id}`
    const usage = used.get(key) ?? {
      provider,
      kind,
      id,
      rows: [],
      storedId: stored?.[provider] === id,
    }
    if (row) usage.rows.push(row)
    used.set(key, usage)
  }
  for (const row of catalogue.media.get(malId) ?? []) {
    const ref = parseArtworkUrl(row.src)
    if (ref?.provider === 'tmdb' && queued.size === 1)
      add('tmdb', null, [...queued][0] as number, row)
    else if (ref?.provider !== 'tvdb' || !ref.id) unattributed.push(row)
    else if (ref.kind === 'series' || ref.kind === 'movie')
      add('tvdb', ref.kind, ref.id, row)
    else if (ref.kind === 'guess' && ref.id === stored?.tvdb)
      add('tvdb', 'series', ref.id, row)
    else unattributed.push(row)
  }
  for (const provider of ['tvdb', 'tmdb'] as const) {
    const id = stored?.[provider]
    const seen = [...used.values()].some(
      (u) => u.provider === provider && u.id === id
    )
    if (id && !seen) add(provider, null, id)
  }
  return { usages: [...used.values()], unattributed }
}
