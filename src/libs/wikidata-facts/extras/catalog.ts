/**
 * Profiles that several people of the whole catalogue claim on Wikidata: one
 * query per id property, whatever is due.
 */
import type { ExtraEntity, ExtraKind } from '../../../types/wikidataExtras.js'
import type { SparqlClient } from '../../images/wikidata/client.js'
import type { IdSource } from '../sparql.js'
import { linksOf } from './links.js'
import { buildProfilesQuery } from './query.js'
import { profileKey } from './shared.js'

export const findCatalogShared = async (
  client: Pick<SparqlClient, 'query'>,
  load: (kind: ExtraKind) => Promise<ExtraEntity[]>
): Promise<Set<string>> => {
  const people = [...(await load('artist')), ...(await load('staff'))]
  const claims = new Map<string, Set<number>>()
  for (const source of ['mal', 'anilist'] as IdSource[]) {
    // An artist and the staff row of one person are one claimant.
    const owners = new Map<number, number>()
    for (const e of people) {
      const id = source === 'mal' ? e.malId : e.anilistId
      if (id !== null) owners.set(id, e.malId ?? -e.id)
    }
    const json = await client.query(buildProfilesQuery(source))
    for (const row of json.results?.bindings ?? []) {
      const person = owners.get(Number(row.id?.value))
      const { prop, value } = row
      if (person === undefined || !prop?.value || !value?.value) continue
      for (const link of linksOf([[prop.value, value.value]])) {
        const key = profileKey(link.url)
        claims.set(key, (claims.get(key) ?? new Set()).add(person))
      }
    }
  }
  return new Set(
    [...claims].filter(([, by]) => by.size > 1).map(([url]) => url)
  )
}
