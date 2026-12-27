/** Owner facts and per-anime ids from Wikidata (keyless, cached, serial). */
import { createSparqlClient } from '../wikidata/client.js'
import { transportGet } from '../wikidata/http.js'
import { createJsonStore } from '../wikidata/state.js'
import { CACHE_DIR } from './ownerCache.js'
import type { RefIds } from './reference.js'
import type { Owner, OwnerKind, Provider } from './types.js'

/** Property ids checked against their Wikidata labels. */
const PROPERTIES = {
  'tvdb-series': 'P4835',
  'tvdb-movie': 'P12196',
  'tmdb-tv': 'P4983',
  'tmdb-movie': 'P4947',
} as const

const client = createSparqlClient({
  http: transportGet,
  store: createJsonStore(`${CACHE_DIR}/wikidata`),
})

type Row = Record<string, string | undefined>

const select = async (
  values: string[],
  body: (list: string) => string,
  size = 300
): Promise<Row[]> => {
  const rows: Row[] = []
  const sorted = [...values].sort()
  for (let i = 0; i < sorted.length; i += size) {
    const json = await client.query(body(sorted.slice(i, i + size).join(' ')))
    for (const binding of json.results?.bindings ?? [])
      rows.push(
        Object.fromEntries(
          Object.entries(binding).map(([name, v]) => [name, v?.value])
        )
      )
  }
  return rows
}

const push = (map: Map<string, string[]>, key: string, value?: string) => {
  if (!value) return
  const list = map.get(key) ?? []
  if (!list.includes(value)) map.set(key, [...list, value])
}

/** Ids Wikidata lists for the items carrying each MyAnimeList anime id. */
export const wikidataByMal = async (
  malIds: number[]
): Promise<Map<number, RefIds>> => {
  const found = new Map<number, RefIds>()
  const wanted = Object.entries(PROPERTIES)
  const rows = await select(
    malIds.map((id) => `"${id}"`),
    (list) => `SELECT ?mal ?p ?v WHERE { VALUES ?mal { ${list} }
      ?item wdt:P4086 ?mal . VALUES ?p { ${wanted.map(([, p]) => `wdt:${p}`).join(' ')} }
      ?item ?p ?v }`,
    500
  )
  for (const row of rows) {
    const name = wanted.find(([, p]) => row.p?.endsWith(`/${p}`))?.[0]
    const id = Number(row.v)
    if (!name || !id) continue
    const [provider, kind] = name.split('-') as [Provider, OwnerKind]
    const ids = found.get(Number(row.mal)) ?? { tvdb: [], tmdb: [] }
    ids[provider].push({ kind, id })
    found.set(Number(row.mal), ids)
  }
  return found
}

/** `provider-kind-id` -> the title Wikidata says it is. */
export const wikidataOwners = async (
  keys: Iterable<string>
): Promise<Map<string, Owner>> => {
  const items = new Map<string, string[]>()
  const all = [...new Set(keys)]
  for (const [name, property] of Object.entries(PROPERTIES)) {
    const ids = all.filter((key) => key.startsWith(`${name}-`))
    const rows = await select(
      ids.map((key) => `"${key.split('-')[2]}"`),
      (list) => `SELECT ?v ?item WHERE { VALUES ?v { ${list} }
        ?item wdt:${property} ?v }`
    )
    for (const row of rows)
      push(items, `${name}-${row.v}`, row.item?.split('/').pop())
  }
  const qids = [...new Set([...items.values()].flat())].map((q) => `wd:${q}`)
  const names = new Map<string, string[]>()
  const english = new Map<string, string>()
  const types = new Map<string, string[]>()
  const years = new Map<string, string[]>()
  const mals = new Map<string, string[]>()
  const qid = (row: Row) => row.item?.split('/').pop() ?? ''
  for (const row of await select(
    qids,
    (list) => `SELECT ?item ?n ?lang WHERE { VALUES ?item { ${list} }
      ?item rdfs:label|skos:altLabel ?n . BIND(lang(?n) AS ?lang)
      FILTER(?lang IN ("en","ja","mul","ja-latn")) }`,
    200
  )) {
    push(names, qid(row), row.n)
    if (row.lang === 'en' && !english.has(qid(row)))
      english.set(qid(row), row.n ?? '')
  }
  for (const row of await select(
    qids,
    (list) => `SELECT ?item ?t WHERE { VALUES ?item { ${list} }
      ?item wdt:P31|wdt:P136 ?type . ?type rdfs:label ?t
      FILTER(lang(?t) = "en") }`
  ))
    push(types, qid(row), row.t)
  for (const row of await select(
    qids,
    (list) => `SELECT ?item ?d WHERE { VALUES ?item { ${list} }
      ?item wdt:P577|wdt:P580|wdt:P582 ?d }`
  ))
    push(years, qid(row), row.d?.slice(0, 4))
  for (const row of await select(
    qids,
    (list) => `SELECT ?item ?m WHERE { VALUES ?item { ${list} }
      ?item wdt:P4086 ?m }`
  ))
    push(mals, qid(row), row.m)

  const owners = new Map<string, Owner>()
  for (const [key, list] of items) {
    const [provider, kind, id] = key.split('-')
    const gather = (map: Map<string, string[]>) =>
      list.flatMap((q) => map.get(q) ?? [])
    const malIds = gather(mals).map(Number)
    const dates = gather(years)
      .map(Number)
      .filter((y) => y > 1900)
    const first = list.map((q) => english.get(q)).find(Boolean)
    const titles = [...new Set([...(first ? [first] : []), ...gather(names)])]
    if (titles.length === 0) continue
    owners.set(key, {
      provider: provider as Provider,
      kind: kind as OwnerKind,
      id: Number(id),
      names: titles,
      year: dates.length ? Math.min(...dates) : null,
      endYear: dates.length ? Math.max(...dates) : null,
      // An item with a MAL anime id is animation whatever its types say.
      genres: [...gather(types), ...(malIds.length ? ['anime'] : [])],
      language: null,
      malIds,
      links: {},
    })
  }
  return owners
}
