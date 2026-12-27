/**
 * One row per claim (`?id ?item ?prop ?value ?precision`). No image, birth
 * date, birth name or other skipped property is asked for.
 */
import type { EntityKind } from '../../types/entityFacts.js'
import { MAX_VALUES_PER_QUERY } from '../images/wikidata/sparql.js'
import type { IdSource } from '../wikidata-facts/sparql.js'

export const ID_PROPERTIES: Record<
  EntityKind,
  Partial<Record<IdSource, string>>
> = {
  staff: { mal: 'P4084', anilist: 'P11227' },
  artist: { mal: 'P4084', anilist: 'P11227' },
  character: { mal: 'P4085', anilist: 'P11736' },
  studio: { mal: 'P11490' },
  magazine: { mal: 'P11300' },
}

/** External id properties of each entity's own kind. */
const PERSON_IDS = {
  imdb: 'P345',
  tmdb: 'P4985',
  musicbrainz: 'P434',
  vgmdb: 'P3435',
  ann: 'P1982',
  bgm: 'P6298',
  anidb: 'P5649',
  discogs: 'P1953',
  vndb: 'P3180',
  spotify: 'P1902',
  anilist: 'P11227',
  fandom: 'P6262',
}
const COMPANY_IDS = {
  tmdb: 'P11806',
  musicbrainz: 'P966',
  vgmdb: 'P3511',
  ann: 'P1983',
  discogs: 'P1955',
  anilist: 'P15095',
  fandom: 'P6262',
}
const IDS: Record<EntityKind, Record<string, string>> = {
  staff: PERSON_IDS,
  artist: {},
  character: {
    anidb: 'P5648',
    bgm: 'P6296',
    anilist: 'P11736',
    fandom: 'P6262',
  },
  studio: COMPANY_IDS,
  magazine: {},
}

const english = (of: string, into: string) =>
  `${of} rdfs:label ${into} FILTER(LANG(${into}) = "en")`

const statement = (property: string, extra = '') =>
  `?item p:${property} ?s . ?s a wikibase:BestRank ; ps:${property} ?v .${extra}`

const current = 'FILTER NOT EXISTS { ?s pq:P582 ?end }'

/** English label of an item value. */
const label = (property: string, prop: string, extra = '') =>
  `${statement(property, extra)} ${english('?v', '?value')} BIND("${prop}" AS ?prop)`

const plain = (property: string, prop: string) =>
  `?item wdt:${property} ?value . BIND("${prop}" AS ?prop)`

const time = (property: string, prop: string) =>
  `?item p:${property} ?s . ?s a wikibase:BestRank ; psv:${property} ?node .
      ?node wikibase:timeValue ?value ; wikibase:timePrecision ?precision .
      BIND("${prop}" AS ?prop)`

const JA = `?item rdfs:label ?value FILTER(LANG(?value) = "ja") BIND("label_ja" AS ?prop)`
const JAPAN = `?item wdt:P27|wdt:P495|wdt:P17 wd:Q17 . BIND("yes" AS ?value) BIND("japan" AS ?prop)`
const ALT = `?item skos:altLabel ?value FILTER(LANG(?value) = "en") BIND("alias" AS ?prop)`
const NOT_HUMAN = 'FILTER NOT EXISTS { ?v wdt:P31 wd:Q5 }'

/** Not the employer (P108): it also names schools and broadcasters. */
const AGENCY = label('P1875', 'agency', ` ${current} ${NOT_HUMAN}`)

/** Year and work of each award, packed in `?extra` as `year|work`. */
const AWARD = `${statement('P166')} ${english('?v', '?value')}
      OPTIONAL { ?s pqv:P585 ?when . ?when wikibase:timeValue ?at ;
        wikibase:timePrecision ?exact . FILTER(?exact >= 9) }
      OPTIONAL { ?s pq:P1686 ?for . ${english('?for', '?work')} }
      BIND(CONCAT(COALESCE(STR(YEAR(?at)), ""), "|", COALESCE(?work, "")) AS ?extra)
      BIND("award" AS ?prop)`

const PEOPLE = [
  plain('P1559', 'native'),
  JA,
  JAPAN,
  time('P570', 'death'),
  time('P2031', 'start'),
  time('P2032', 'end'),
  label('P106', 'occupation'),
  AWARD,
  plain('P742', 'alias'),
  AGENCY,
]

const ORG = [plain('P1448', 'native'), plain('P1705', 'native'), JA, JAPAN, ALT]

const item = (property: string, prop: string) =>
  `${statement(property, ` ${current}`)} BIND(?v AS ?value) BIND("${prop}" AS ?prop)`

/** With the city or region: a ward's name alone says little. */
const HEADQUARTERS = `${statement('P159', ` ${current}`)} ${english('?v', '?place')}
      OPTIONAL { ?v wdt:P131 ?up . ${english('?up', '?region')} }
      BIND(IF(BOUND(?region), CONCAT(?place, ", ", ?region), ?place) AS ?value)
      BIND("headquarters" AS ?prop)`

const EN = `${english('?item', '?value')} BIND("label_en" AS ?prop)`

const BRANCHES: Record<EntityKind, string[]> = {
  staff: [...PEOPLE, label('P69', 'education'), label('P800', 'notable_work')],
  artist: [
    ...PEOPLE,
    label('P136', 'genre'),
    label('P1303', 'instrument'),
    label('P264', 'label'),
    item('P463', 'member_of'),
    item('P527', 'has_part'),
  ],
  character: [
    JA,
    EN,
    ALT,
    label('P1884', 'hair'),
    label('P1340', 'eye'),
    label('P106', 'occupation'),
    label('P463', 'affiliation', ` ${current}`),
    label('P1416', 'affiliation', ` ${current}`),
    label('P170', 'creator'),
    label('P4584', 'first_appearance'),
  ],
  studio: [
    ...ORG,
    HEADQUARTERS,
    label('P112', 'founder'),
    label('P749', 'parent', ` ${current}`),
    label('P127', 'owner', ` ${current}`),
  ],
  magazine: [...ORG, label('P123', 'publisher'), label('P2360', 'demographic')],
}

export const buildIdsQuery = (property: string): string =>
  `SELECT ?id WHERE { ?item wdt:${property} ?id }`

export const buildFactsQuery = (
  kind: EntityKind,
  source: IdSource,
  ids: number[]
): string => {
  const property = ID_PROPERTIES[kind][source]
  if (!property) throw new Error(`${kind} has no ${source} id property`)
  if (ids.length === 0 || ids.length > MAX_VALUES_PER_QUERY) {
    throw new RangeError(`VALUES chunk must hold 1-${MAX_VALUES_PER_QUERY} ids`)
  }
  const values = ids.map((id) => `"${Math.trunc(id)}"`).join(' ')
  const branches = [
    ...BRANCHES[kind],
    ...Object.entries(IDS[kind]).map(([name, p]) => plain(p, name)),
  ].map((b) => `    {\n      ${b}\n    }`)
  return `SELECT ?id ?item ?prop ?value ?extra ?precision WHERE {
  VALUES ?id { ${values} }
  ?item wdt:${property} ?id .
  OPTIONAL {
${branches.join(' UNION\n')}
  }
}`
}
