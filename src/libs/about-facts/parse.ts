/** One outcome per labelled field of a biography. */
import type {
  AboutFacts,
  AboutField,
  Outcome,
  SkipReason,
} from '../../types/aboutFacts.js'
import { type Entry, readEntries } from './lines.js'
import { readMeasure } from './measure.js'
import { readAge, readBirthday, readBloodType } from './values.js'

const READERS: Record<AboutField, (text: string) => Outcome> = {
  age: readAge,
  height: (text) => readMeasure('height', text),
  weight: (text) => readMeasure('weight', text),
  blood_type: readBloodType,
  birthday: readBirthday,
}

const APPROXIMATE = /^(?:about|around|approx|roughly|over|a little|~)/i

const read = (entry: Entry): Outcome => {
  if (entry.approximate || APPROXIMATE.test(entry.value))
    return { skip: 'approximate' }
  // `Part II: 35`: the value carries its own sub-label.
  if (entry.qualified || entry.value.includes(':')) return { skip: 'qualified' }
  return READERS[entry.field](entry.value)
}

/** Why the whole field is unusable, whatever its lines say. */
const blocked = (entries: Entry[]): SkipReason | null => {
  if (entries.every((e) => e.hidden)) return 'spoiler'
  if (entries.every((e) => e.late)) return 'after_prose'
  return null
}

export const parseAbout = (about: string): AboutFacts => {
  const byField = new Map<AboutField, Entry[]>()
  for (const entry of readEntries(about)) {
    const list = byField.get(entry.field) ?? []
    list.push(entry)
    byField.set(entry.field, list)
  }

  const facts: AboutFacts = {}
  for (const [field, all] of byField) {
    // A label with nothing after it says nothing, unless a spoiler hid it.
    const entries = all.filter((e) => e.value !== '')
    const first = entries[0] ?? (all[0] as Entry)
    const line = (entries.find((e) => !e.hidden && !e.late) ?? first).line
    if (entries.length === 0) {
      facts[field] = { skip: 'empty', line }
      continue
    }
    const reason = blocked(entries)
    if (reason) {
      facts[field] = { skip: reason, line }
      continue
    }
    const outcomes = new Map(
      entries.map((e) => {
        const outcome = read(e)
        return [JSON.stringify(outcome), outcome]
      })
    )
    const [only] = outcomes.values()
    facts[field] =
      outcomes.size === 1 && only
        ? { ...only, line }
        : { skip: 'several_values', line }
  }
  return facts
}
