/** Which of an entity's exact ids Wikidata holds. */
import type { SparqlClient } from '../images/wikidata/client.js'
import { knownIds } from '../images/wikidata/ids.js'
import type { IdSource } from './sparql.js'

export interface Identified {
  malId: number | null
  anilistId: number | null
}

export const loadKnown = async (
  client: Pick<SparqlClient, 'query'>,
  properties: Partial<Record<IdSource, string>>
) => {
  const lists = new Map<IdSource, Set<number>>()
  for (const source of ['mal', 'anilist'] as const) {
    const property = properties[source]
    if (property) lists.set(source, await knownIds(client, property))
  }
  /** The id to ask about, if Wikidata has it. */
  const idOf = (source: IdSource, entity: Identified): number[] => {
    const id = source === 'mal' ? entity.malId : entity.anilistId
    return id !== null && lists.get(source)?.has(id) ? [id] : []
  }
  const listed = (entity: Identified) =>
    idOf('mal', entity).length + idOf('anilist', entity).length > 0
  return {
    idOf,
    /** Listed first: the others are tried without any request. */
    split: <T extends Identified>(entities: T[]): [T[], T[]] => [
      entities.filter(listed),
      entities.filter((e) => !listed(e)),
    ],
  }
}
