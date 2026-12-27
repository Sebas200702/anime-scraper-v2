/** The existing Wikidata step for artists, asked by item instead of MAL id. */
import type { Draft } from '../../types/entityFacts.js'
import { mergeDrafts } from '../entity-facts/draft.js'
import { buildFactsQuery } from '../entity-facts/query.js'
import { isSensitiveFact } from '../entity-facts/sensitive.js'
import { draftFromClaims } from '../entity-facts/wikidata.js'
import type { SparqlClient } from '../images/wikidata/client.js'
import { chunk } from '../images/wikidata/sparql.js'
import { parseExtras } from '../wikidata-facts/extras/parse.js'

export interface Item {
  id: number
  name: string
  item: string
}

const BY_MAL = /VALUES \?id \{[^}]*\}\s*\?item wdt:P4084 \?id \./

/** The artist query with the items given, so no MAL id is needed. */
export const itemsQuery = (items: Item[]): string => {
  const query = buildFactsQuery(
    'artist',
    'mal',
    items.map((i) => i.id)
  )
  if (!BY_MAL.test(query)) throw new Error('The facts query changed shape')
  const values = items.map((i) => `("${i.id}" wd:${i.item})`).join(' ')
  return query.replace(BY_MAL, `VALUES (?id ?item) { ${values} }`)
}

export interface Drafted {
  drafts: Map<number, Draft>
  /**
   * Artists with a sensitive occupation (politics, religion...): their own
   * sites would tell it, so no link of theirs is stored.
   */
  noLinks: Set<number>
}

export const wikidataDrafts = async (
  items: Item[],
  client: Pick<SparqlClient, 'query'>
): Promise<Drafted> => {
  const drafts = new Map<number, Draft>()
  const noLinks = new Set<number>()
  for (const part of chunk(items, 50)) {
    const json = await client.query(itemsQuery(part))
    const claims = parseExtras(json, new Set(part.map((i) => i.id)))
    for (const { id, name, item } of part) {
      const own = claims.get(id)?.get(item)
      if (!own) continue
      const occupations = [...(own.get('occupation')?.values() ?? [])]
      if (occupations.some((o) => isSensitiveFact('occupation', o.value)))
        noLinks.add(id)
      const draft = draftFromClaims('artist', item, own, name)
      drafts.set(id, mergeDrafts('artist', name, [draft]))
    }
  }
  return { drafts, noLinks }
}
