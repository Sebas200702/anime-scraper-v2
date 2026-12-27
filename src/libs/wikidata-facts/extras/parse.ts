import type { ItemClaims } from '../../../types/wikidataExtras.js'
import type { SparqlJson } from '../../images/wikidata/sparql.js'

/** External id -> Wikidata item -> property -> distinct claims. */
export const parseExtras = (
  json: SparqlJson,
  requested: ReadonlySet<number>
): Map<number, Map<string, ItemClaims>> => {
  const out = new Map<number, Map<string, ItemClaims>>()
  for (const row of json.results?.bindings ?? []) {
    const id = Number(row.id?.value)
    const item = row.item?.value?.split('/').pop()
    if (!requested.has(id) || !item) continue
    const items = out.get(id) ?? new Map<string, ItemClaims>()
    out.set(id, items)
    const claims: ItemClaims = items.get(item) ?? new Map()
    items.set(item, claims)

    const prop = row.prop?.value
    const value = row.value?.value
    if (!prop || !value) continue
    const extra = row.extra?.value
    const precision = Number(row.precision?.value) || undefined
    const list = claims.get(prop) ?? new Map()
    claims.set(prop, list)
    list.set(`${value}|${extra}|${precision}`, { value, extra, precision })
  }
  return out
}
