/**
 * One row per claim (`?prop ?value ?extra ?precision`), so several links do
 * not multiply each other. No image property: images belong elsewhere.
 */
import type { ExtraKind } from '../../../types/wikidataExtras.js'
import { MAX_VALUES_PER_QUERY } from '../../images/wikidata/sparql.js'
import type { IdSource } from '../sparql.js'

/** Artists are linked to a MAL person (and through staff to AniList). */
export const PROPERTIES: Record<
  ExtraKind,
  Partial<Record<IdSource, string>>
> = {
  artist: { mal: 'P4084', anilist: 'P11227' },
  staff: { mal: 'P4084', anilist: 'P11227' },
  producer: { mal: 'P11490' },
}

const english = (of: string, into: string) =>
  `${of} rdfs:label ${into} FILTER(LANG(${into}) = "en")`

/** Best-rank statement without an end date, so dead accounts stay out. */
const current = (property: string, prop: string) =>
  `?item p:${property} ?s . ?s a wikibase:BestRank ; ps:${property} ?value .
      FILTER NOT EXISTS { ?s pq:P582 ?end } BIND("${prop}" AS ?prop)`

const time = (property: string, prop: string) =>
  `?item p:${property} ?s . ?s a wikibase:BestRank ; psv:${property} ?node .
      ?node wikibase:timeValue ?value ; wikibase:timePrecision ?precision .
      BIND("${prop}" AS ?prop)`

const countryCode = (property: string, prop: string) =>
  `?item wdt:${property} ?c . ?c wdt:P297 ?value . BIND("${prop}" AS ?prop)`

const wikipedia = (language: string) =>
  `?value schema:about ?item ; schema:isPartOf <https://${language}.wikipedia.org/> .
      BIND("wikipedia_${language}" AS ?prop)`

const LINKS = [
  current('P856', 'website'),
  current('P2002', 'x'),
  current('P2003', 'instagram'),
  current('P2397', 'youtube'),
  current('P7085', 'tiktok'),
  current('P2013', 'facebook'),
  wikipedia('en'),
  wikipedia('ja'),
]

const BRANCHES: Record<ExtraKind, string[]> = {
  staff: [
    `?item wdt:P19 ?place . ${english('?place', '?value')}
      OPTIONAL { ?place wdt:P17 ?c . ${english('?c', '?extra')} }
      BIND("birthplace" AS ?prop)`,
    `?item wdt:P1853 ?b . ${english('?b', '?value')} BIND("blood" AS ?prop)`,
    `?item p:P2048 ?s . ?s a wikibase:BestRank ; psv:P2048 ?node .
      ?node wikibase:quantityAmount ?value ; wikibase:quantityUnit ?extra .
      BIND("height" AS ?prop)`,
    ...LINKS,
  ],
  producer: [countryCode('P17', 'country'), ...LINKS],
  artist: [
    `?item wdt:P31 ?value . BIND("class" AS ?prop)
      OPTIONAL { ?value wdt:P279* wd:Q2088357 . BIND("group" AS ?extra) }`,
    countryCode('P27', 'citizenship'),
    countryCode('P495', 'origin'),
    time('P569', 'birth'),
    time('P571', 'formed'),
    ...LINKS,
  ],
}

export const buildExtrasQuery = (
  kind: ExtraKind,
  source: IdSource,
  ids: number[]
): string => {
  const property = PROPERTIES[kind][source]
  if (!property) throw new Error(`${kind} has no ${source} id property`)
  if (ids.length === 0 || ids.length > MAX_VALUES_PER_QUERY) {
    throw new RangeError(`VALUES chunk must hold 1-${MAX_VALUES_PER_QUERY} ids`)
  }
  const values = ids.map((id) => `"${Math.trunc(id)}"`).join(' ')
  const branches = BRANCHES[kind].map((b) => `    {\n      ${b}\n    }`)
  return `SELECT ?id ?item ?prop ?value ?extra ?precision WHERE {
  VALUES ?id { ${values} }
  ?item wdt:${property} ?id .
  OPTIONAL {
${branches.join(' UNION\n')}
  }
}`
}

/** Every profile of every item that has the id, to see who shares one. */
export const buildProfilesQuery = (
  source: IdSource
): string => `SELECT ?id ?prop ?value WHERE {
  ?item wdt:${PROPERTIES.staff[source]} ?id .
${LINKS.filter((l) => !l.includes('wikipedia'))
  .map((b) => `  {\n      ${b}\n    }`)
  .join(' UNION\n')}
}`

export const hasSource = (kind: ExtraKind, source: IdSource): boolean =>
  PROPERTIES[kind][source] !== undefined
