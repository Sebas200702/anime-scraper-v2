import type { FactKind } from '../../types/wikidataFacts.js'
import { MAX_VALUES_PER_QUERY } from '../images/wikidata/sparql.js'

export type IdSource = 'mal' | 'anilist'

/** Exact-id properties: people P4084/P11227, characters P4085/P11736. */
export const ID_PROPERTIES: Record<
  FactKind,
  Partial<Record<IdSource, string>>
> = {
  staff: { mal: 'P4084', anilist: 'P11227' },
  character: { mal: 'P4085', anilist: 'P11736' },
  producer: { mal: 'P11490' },
}

/** Best-rank time with its precision. */
const time = (property: string, name: string) => `  OPTIONAL {
    ?item p:${property} ?${name}Statement .
    ?${name}Statement a wikibase:BestRank ; psv:${property} ?${name}Node .
    ?${name}Node wikibase:timeValue ?${name} ; wikibase:timePrecision ?${name}Precision .
  }`

const GENDER = '  OPTIONAL { ?item wdt:P21 ?gender }'

const BLOOD = `  OPTIONAL {
    ?item wdt:P1853 ?bloodItem .
    ?bloodItem rdfs:label ?blood FILTER(LANG(?blood) = "en")
  }`

const HEIGHT = `  OPTIONAL {
    ?item p:P2048 ?heightStatement .
    ?heightStatement a wikibase:BestRank ; psv:P2048 ?heightNode .
    ?heightNode wikibase:quantityAmount ?height ; wikibase:quantityUnit ?unit .
  }`

const FACTS: Record<FactKind, string[]> = {
  staff: [GENDER, time('P569', 'birth')],
  character: [
    GENDER,
    time('P569', 'birth'),
    BLOOD,
    HEIGHT,
    '  OPTIONAL { ?item wdt:P3150 ?monthDay }',
  ],
  producer: [time('P571', 'inception')],
}

export const buildFactsQuery = (
  kind: FactKind,
  source: IdSource,
  ids: number[]
): string => {
  const property = ID_PROPERTIES[kind][source]
  if (!property) throw new Error(`${kind} has no ${source} id property`)
  if (ids.length === 0 || ids.length > MAX_VALUES_PER_QUERY) {
    throw new RangeError(`VALUES chunk must hold 1-${MAX_VALUES_PER_QUERY} ids`)
  }
  const values = ids.map((id) => `"${Math.trunc(id)}"`).join(' ')
  return `SELECT * WHERE {
  VALUES ?id { ${values} }
  ?item wdt:${property} ?id .
${FACTS[kind].join('\n')}
}`
}
