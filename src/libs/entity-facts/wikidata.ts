/** The claims of one Wikidata item as a draft. */
import type {
  AwardDetail,
  Draft,
  EntityKind,
  Fact,
} from '../../types/entityFacts.js'
import type { ItemClaims } from '../../types/wikidataExtras.js'
import { formatBirthday, readDate } from '../wikidata-facts/dates.js'
import { isSensitiveFact } from './sensitive.js'
import {
  ID_FORMATS,
  checkExternalId,
  emptyDraft,
  fold,
  isNativeScript,
  readAgency,
  readValue,
} from './values.js'

const FACTS: Record<EntityKind, string[]> = {
  staff: [
    'occupation',
    'education',
    'agency',
    'award',
    'notable_work',
    'alias',
  ],
  artist: [
    'occupation',
    'genre',
    'instrument',
    'label',
    'agency',
    'award',
    'alias',
  ],
  character: [
    'occupation',
    'affiliation',
    'creator',
    'first_appearance',
    'alias',
  ],
  studio: ['founder', 'parent', 'owner', 'alias'],
  magazine: ['founder', 'parent', 'owner', 'alias'],
}

const valuesOf = (claims: ItemClaims, prop: string) =>
  [...(claims.get(prop)?.values() ?? [])].sort((a, b) =>
    a.value.localeCompare(b.value)
  )

const dateOf = (claims: ItemClaims, prop: string) =>
  valuesOf(claims, prop).flatMap((c) => {
    const date = readDate({ time: c.value, precision: c.precision ?? 0 })
    return date ? [date] : []
  })

const native = (kind: EntityKind, claims: ItemClaims): string | undefined => {
  const first = (prop: string) =>
    valuesOf(claims, prop)
      .map((c) => c.value.trim())
      .find(isNativeScript)
  if (kind === 'character') return first('label_ja')
  return (
    first('native') ?? (claims.has('japan') ? first('label_ja') : undefined)
  )
}

const colour = (claims: ItemClaims, prop: string, suffix: RegExp): string =>
  [
    ...new Set(
      valuesOf(claims, prop).map((c) => c.value.replace(suffix, '').trim())
    ),
  ]
    .slice(0, 3)
    .join(', ')

const DEMOGRAPHIC = /^(?:sh[oō]nen|sh[oō]jo|seinen|josei|children)/i

const words = (name: string) =>
  name
    .split(/[\s,]+/)
    .map(fold)
    .filter(Boolean)

/** A name kept under another English label belongs to someone else. */
const otherName = (claims: ItemClaims, name: string): boolean => {
  const label = valuesOf(claims, 'label_en')[0]?.value
  if (!label || !name) return false
  const mine = new Set(words(name))
  return !words(label).some((w) => mine.has(w))
}

const columnsOf = (kind: EntityKind, claims: ItemClaims, stored: string) => {
  const columns: Draft['columns'] = {}
  const set = (name: string, value: string | number | null | undefined) => {
    if (value) columns[name] = value
  }
  const alias = kind === 'character' && otherName(claims, stored)
  const name = alias ? undefined : native(kind, claims)
  set(kind === 'character' ? 'name_kanji' : 'name_native', name)
  if (kind === 'staff' || kind === 'artist') {
    const deaths = dateOf(claims, 'death').map((d) => formatBirthday(d))
    // Two different dates are a dispute: neither is written.
    if (new Set(deaths).size === 1) set('death_date', deaths[0])
    const from = dateOf(claims, 'start').map((d) => d.year)
    const to = dateOf(claims, 'end').map((d) => d.year)
    const start = from.length ? Math.min(...from) : null
    const end = to.length ? Math.max(...to) : null
    set('active_from', start)
    if (!start || !end || end >= start) set('active_to', end)
  }
  if (kind === 'character') {
    set('hair_color', colour(claims, 'hair', / hair$/i))
    set('eye_color', colour(claims, 'eye', / eyes?$/i))
  }
  for (const prop of ['headquarters', 'publisher', 'demographic']) {
    const value = readValue(valuesOf(claims, prop)[0]?.value ?? '')
    if (prop !== 'demographic' || DEMOGRAPHIC.test(value ?? ''))
      set(prop, value)
  }
  return columns
}

const ITEM_ID = /^Q\d+$/

const readTitle = (raw: string) => (ITEM_ID.test(raw) ? null : readValue(raw))

const detailsOf = (packed: string[]): AwardDetail[] => {
  const out = new Map<string, AwardDetail>()
  for (const extra of packed) {
    const [year, ...rest] = extra.split('|')
    const work = readTitle(rest.join('|'))
    const detail = {
      ...(Number(year) > 0 ? { year: Number(year) } : {}),
      ...(work ? { work } : {}),
    }
    if (Object.keys(detail).length) out.set(JSON.stringify(detail), detail)
  }
  return [...out.values()].sort(
    (a, b) =>
      (a.year ?? Infinity) - (b.year ?? Infinity) ||
      (a.work ?? '').localeCompare(b.work ?? '')
  )
}

/** One fact per award, however many times it was won. */
const awardsOf = (claims: ItemClaims): Fact[] => {
  const won = new Map<string, string[]>()
  for (const { value, extra } of valuesOf(claims, 'award')) {
    const name = readTitle(value)
    if (name) won.set(name, [...(won.get(name) ?? []), extra ?? ''])
  }
  return [...won].map(([value, packed]) => {
    const details = detailsOf(packed)
    return {
      kind: 'award',
      value,
      source: 'wikidata',
      ...(details.length ? { details } : {}),
    }
  })
}

export const draftFromClaims = (
  kind: EntityKind,
  item: string,
  claims: ItemClaims,
  stored = ''
): Draft => {
  const draft = emptyDraft()
  draft.columns = columnsOf(kind, claims, stored)
  for (const fact of FACTS[kind]) {
    if (fact === 'award') {
      draft.facts.push(...awardsOf(claims))
      continue
    }
    for (const { value } of valuesOf(claims, fact)) {
      const read = fact === 'agency' ? readAgency : readValue
      const clean = read(value)
      if (clean)
        draft.facts.push({ kind: fact, value: clean, source: 'wikidata' })
    }
  }
  // Ids of a kind whose properties were not asked for are never present.
  for (const source of Object.keys(ID_FORMATS))
    for (const { value } of valuesOf(claims, source)) {
      const id = checkExternalId(source, value)
      if (id) draft.ids.push({ source, value: id })
    }
  if (kind !== 'artist') draft.ids.push({ source: 'wikidata', value: item })
  if (kind === 'staff' || kind === 'artist')
    draft.facts = draft.facts.filter((f) => !isSensitiveFact(f.kind, f.value))
  return draft
}
