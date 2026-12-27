/**
 * Every value Wikidata holds for an id property, in one query: what is not on
 * the list needs no request of its own.
 */
import { type SparqlClient, isTransientError } from './client.js'
import type { SparqlJson } from './sparql.js'

const listQuery = (property: string, filter = '') =>
  `SELECT ?id WHERE { ?item wdt:${property} ?id${filter} }`

const idsOf = (json: SparqlJson) =>
  (json.results?.bindings ?? []).map((row) => Number(row.id?.value))

export const knownIds = async (
  client: Pick<SparqlClient, 'query'>,
  property: string
): Promise<Set<number>> => {
  try {
    return new Set(idsOf(await client.query(listQuery(property))))
  } catch (error) {
    if (!isTransientError(error)) throw error
  }
  // Too big for one answer: by the first digit of the id.
  const out = new Set<number>()
  for (const digit of '123456789') {
    const slice = ` . FILTER(STRSTARTS(?id, "${digit}"))`
    for (const id of idsOf(await client.query(listQuery(property, slice))))
      out.add(id)
  }
  return out
}
