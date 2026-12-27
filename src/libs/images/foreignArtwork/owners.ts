/** An owner's identity: Wikidata merged with the reverse reference. */
import type { Catalogue } from './data.js'
import { animeNames } from './names.js'
import type { Reference } from './reference.js'
import type { Owner, OwnerKind, Provider } from './types.js'

export const ownerResolver =
  (catalogue: Catalogue, reference: Reference, wikidata: Map<string, Owner>) =>
  (key: string): Owner | null => {
    const known = wikidata.get(key)
    const listed = (reference.byTitle.get(key) ?? []).flatMap((id) => {
      const anime = catalogue.anime.get(id)
      return anime ? [anime] : []
    })
    if (listed.length === 0) return known ?? null
    const [provider, kind, id] = key.split('-')
    const years = [
      ...listed.map((a) => a.year),
      known?.year,
      known?.endYear,
    ].filter((year): year is number => !!year)
    return {
      provider: provider as Provider,
      kind: kind as OwnerKind,
      id: Number(id),
      names: [
        ...new Set([...(known?.names ?? []), ...listed.flatMap(animeNames)]),
      ],
      year: years.length ? Math.min(...years) : null,
      endYear: years.length ? Math.max(...years) : null,
      genres: [...(known?.genres ?? []), 'Animation'],
      language: null,
      malIds: [...(known?.malIds ?? []), ...listed.map((a) => a.malId)],
      links: {},
    }
  }
