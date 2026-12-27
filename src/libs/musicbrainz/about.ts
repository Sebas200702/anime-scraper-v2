/** What Wikidata says about an item, as a second opinion on MusicBrainz. */
import { chunk } from '../../utils/chunk.js'
import type { SparqlClient } from '../images/wikidata/client.js'

export interface About {
  musician: boolean
  group: boolean
  /** It holds an id of an anime database. */
  anime: boolean
  country: string | null
  /** Formation, `YYYY` or `YYYY-MM-DD` as precise as Wikidata is. */
  inception: string | null
}

const ITEM = /^Q[1-9]\d*$/
const BATCH = 200

export const aboutQuery = (items: string[]): string => {
  if (!items.every((i) => ITEM.test(i))) throw new Error('Not an item id')
  const values = `VALUES ?item { ${items.map((i) => `wd:${i}`).join(' ')} }`
  const branch = (pattern: string, prop: string, value = '"yes"') =>
    `{ ${values} ${pattern} BIND("${prop}" AS ?prop) BIND(${value} AS ?value) }`
  const is = (path: string, type: string) =>
    `FILTER EXISTS { ?item ${path}/wdt:P279* wd:${type} }`
  return `SELECT ?item ?prop ?value WHERE {
  ${[
    branch(is('wdt:P106', 'Q639669'), 'musician'),
    branch(is('wdt:P106', 'Q2405480'), 'musician'),
    branch(is('wdt:P31', 'Q2088357'), 'group'),
    branch('?item wdt:P5649|wdt:P1982|wdt:P4084|wdt:P3435 ?x .', 'anime'),
    `{ ${values} ?item wdt:P27|wdt:P495/wdt:P297 ?value . BIND("country" AS ?prop) }`,
    `{ ${values} ?item p:P571/psv:P571 ?n . ?n wikibase:timeValue ?t ; wikibase:timePrecision ?p .
      FILTER(?p >= 9) BIND("inception" AS ?prop)
      BIND(IF(?p >= 11, SUBSTR(STR(?t), 1, 10), SUBSTR(STR(?t), 1, 4)) AS ?value) }`,
  ].join(' UNION\n  ')}
}`
}

type Rows = { prop: string; value: string }[]

const aboutOf = (rows: Rows): About => {
  const values = (prop: string) =>
    rows.filter((r) => r.prop === prop).map((r) => r.value)
  const countries = values('country').filter((c) => /^[A-Z]{2}$/.test(c))
  const started = new Set(values('inception'))
  return {
    musician: values('musician').length > 0,
    group: values('group').length > 0,
    anime: values('anime').length > 0,
    country: countries.length === 1 ? (countries[0] as string) : null,
    inception: started.size === 1 ? ([...started][0] as string) : null,
  }
}

export const NOTHING: About = aboutOf([])

export const aboutItems = async (
  items: string[],
  client: Pick<SparqlClient, 'query'>
): Promise<Map<string, About>> => {
  const out = new Map<string, About>()
  for (const part of chunk(items, BATCH)) {
    const json = await client.query(aboutQuery(part))
    const rows = new Map<string, Rows>()
    for (const r of json.results?.bindings ?? []) {
      const item = r.item?.value?.split('/').pop() ?? ''
      const row = { prop: r.prop?.value ?? '', value: r.value?.value ?? '' }
      rows.set(item, [...(rows.get(item) ?? []), row])
    }
    for (const item of part) out.set(item, aboutOf(rows.get(item) ?? []))
  }
  return out
}
