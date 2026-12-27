/**
 * Profiles that several people claim (an agency's or a unit's account) are
 * nobody's own. Found by one silent pass over every person before any write;
 * an artist and the staff row of the same person are one claimant.
 */
import type { ExtraKind, ExtrasStore } from '../../../types/wikidataExtras.js'
import type { ExtrasDeps } from './run.js'

const PEOPLE: ExtraKind[] = ['artist', 'staff']

/** Profiles ignore the case of a handle. */
export const profileKey = (url: string): string => url.toLowerCase()

export const findSharedProfiles = async (
  deps: ExtrasDeps,
  pass: (kinds: ExtraKind[], deps: ExtrasDeps) => Promise<unknown>
): Promise<Set<string>> => {
  const people = new Map<string, number>()
  const claims = new Map<string, Set<number>>()
  const store: ExtrasStore = {
    load: async (kind, limit) => {
      const entities = await deps.store.load(kind, limit)
      for (const e of entities) people.set(`${kind}:${e.id}`, e.malId ?? -e.id)
      return entities
    },
    fill: async () => 0,
    addLinks: async (kind, links) => {
      for (const link of links) {
        if (link.site === 'Wikipedia') continue
        const key = profileKey(link.url)
        const by = claims.get(key) ?? new Set<number>()
        claims.set(key, by.add(people.get(`${kind}:${link.id}`) as number))
      }
      return 0
    },
  }
  const processed = {
    has: () => false,
    add: () => undefined,
    size: () => 0,
    save: async () => {},
  }
  await pass(PEOPLE, {
    ...deps,
    store,
    processed,
    dry: false,
    fresh: true,
    log: () => {},
  })
  return new Set(
    [...claims].filter(([, by]) => by.size > 1).map(([url]) => url)
  )
}
