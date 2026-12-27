import type { RawFacts } from '../../types/wikidataFacts.js'
import type { SparqlJson } from '../images/wikidata/sparql.js'

/** External id -> Wikidata item -> the values that item holds. */
export type ItemsById = Map<number, Map<string, RawFacts>>

const emptyFacts = (): RawFacts => ({
  genders: new Set(),
  births: new Map(),
  bloods: new Set(),
  heights: new Map(),
  inceptions: new Map(),
  monthDayOnly: false,
})

export const parseFacts = (
  json: SparqlJson,
  requested: ReadonlySet<number>
): ItemsById => {
  const out: ItemsById = new Map()
  for (const row of json.results?.bindings ?? []) {
    const id = Number(row.id?.value)
    const item = row.item?.value?.split('/').pop()
    if (!requested.has(id) || !item) continue
    const items = out.get(id) ?? new Map<string, RawFacts>()
    out.set(id, items)
    const facts = items.get(item) ?? emptyFacts()
    items.set(item, facts)

    const value = (name: string) => row[name]?.value
    const gender = value('gender')
    if (gender) facts.genders.add(gender)
    const blood = value('blood')
    if (blood) facts.bloods.add(blood)
    const height = value('height')
    const unit = value('unit')
    if (height && unit)
      facts.heights.set(`${height} ${unit}`, { amount: height, unit })
    for (const [name, into] of [
      ['birth', facts.births],
      ['inception', facts.inceptions],
    ] as const) {
      const time = value(name)
      const precision = Number(value(`${name}Precision`))
      if (time) into.set(`${time}/${precision}`, { time, precision })
    }
    if (value('monthDay') && facts.births.size === 0) facts.monthDayOnly = true
  }
  return out
}
