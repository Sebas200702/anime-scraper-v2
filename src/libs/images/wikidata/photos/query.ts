/** P18 of items, with the years that tell whether a file can show them. */
import type { SparqlJson } from '../sparql.js'

const ITEM = /^Q[1-9]\d*$/

/** `by`: a property holding our id (P434 MusicBrainz), or the item itself. */
export const photoQuery = (by: string | null, keys: string[]): string => {
  if (by === null && !keys.every((k) => ITEM.test(k)))
    throw new Error('Not an item id')
  const values = by
    ? `VALUES ?key { ${keys.map((k) => JSON.stringify(k)).join(' ')} }
  ?item wdt:${by} ?key .`
    : `VALUES ?item { ${keys.map((k) => `wd:${k}`).join(' ')} }
  BIND(STRAFTER(STR(?item), "entity/") AS ?key)`
  return `SELECT ?key ?item ?img ?rank ?born ?died ?began WHERE {
  ${values}
  ?item p:P18 ?s . ?s ps:P18 ?img ; wikibase:rank ?rank .
  FILTER(?rank != wikibase:DeprecatedRank)
  OPTIONAL { ?item wdt:P569 ?born }
  OPTIONAL { ?item wdt:P570 ?died }
  OPTIONAL { ?item wdt:P571 ?began }
}`
}

export interface Candidate {
  /** Commons file names, preferred rank first. */
  files: string[]
  born: number | null
  died: number | null
  began: number | null
}

const PREFIX = '/wiki/Special:FilePath/'

const fileName = (uri: string | undefined): string | null => {
  const at = uri?.indexOf(PREFIX) ?? -1
  if (!uri || at < 0) return null
  try {
    return decodeURIComponent(uri.slice(at + PREFIX.length))
  } catch {
    return null
  }
}

const yearOf = (value: string | undefined): number | null =>
  Number(/^(\d{4})-/.exec(value ?? '')?.[1]) || null

/** By key; a key two items answer to is nobody's. */
export const parsePhotos = (json: SparqlJson): Map<string, Candidate> => {
  const found = new Map<
    string,
    Candidate & { items: Set<string>; ranked: Map<string, number> }
  >()
  for (const row of json.results?.bindings ?? []) {
    const key = row.key?.value
    const name = fileName(row.img?.value)
    if (!key || !name) continue
    const entry = found.get(key) ?? {
      files: [],
      born: null,
      died: null,
      began: null,
      items: new Set<string>(),
      ranked: new Map<string, number>(),
    }
    entry.items.add(row.item?.value ?? '')
    entry.ranked.set(name, row.rank?.value?.includes('Preferred') ? 0 : 1)
    entry.born ??= yearOf(row.born?.value)
    entry.died ??= yearOf(row.died?.value)
    entry.began ??= yearOf(row.began?.value)
    found.set(key, entry)
  }
  return new Map(
    [...found]
      .filter(([, e]) => e.items.size === 1)
      .map(([key, { ranked, born, died, began }]) => [
        key,
        {
          born,
          died,
          began,
          files: [...ranked]
            .sort(([a, x], [b, y]) => x - y || a.localeCompare(b))
            .map(([name]) => name),
        },
      ])
  )
}
