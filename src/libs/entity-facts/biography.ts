/**
 * The labelled values of a biography. Prose is never copied; hometown is not
 * a birthplace and is not read.
 */
import type { Draft, EntityKind } from '../../types/entityFacts.js'
import { parseAbout } from '../about-facts/parse.js'
import { readDeathDate } from './death.js'
import { linksFromLine } from './handles.js'
import { type Line, readLines, splitList } from './lines.js'
import { emptyDraft, readAgency, readValue } from './values.js'

const COLOURS =
  /^(?:(?:light|dark|pale|strawberry|platinum|dirty|ash) )?(?:black|brown|blond|blonde|red|blue|green|pink|purple|violet|white|silver|gr[ae]y|orange|yellow|gold|golden|hazel|amber|teal|aqua|turquoise|lavender|crimson|magenta|maroon|navy|cyan)$/i

const FACT_LABELS: Record<string, Record<string, string>> = {
  staff: {
    affiliation: 'agency',
    agency: 'agency',
    hobby: 'hobby',
    hobbies: 'hobby',
    'hobbies & special skills': 'hobby',
  },
  artist: { affiliation: 'agency', agency: 'agency' },
  character: {
    affiliation: 'affiliation',
    affiliations: 'affiliation',
    occupation: 'occupation',
    occupations: 'occupation',
    race: 'species',
    species: 'species',
    like: 'like',
    likes: 'like',
    dislike: 'dislike',
    dislikes: 'dislike',
    hobby: 'hobby',
    hobbies: 'hobby',
    debut: 'first_appearance',
    'first appearance': 'first_appearance',
  },
}

const COLOUR_LABELS: Record<string, string> = {
  hair: 'hair_color',
  'hair color': 'hair_color',
  'hair colour': 'hair_color',
  eye: 'eye_color',
  eyes: 'eye_color',
  'eye color': 'eye_color',
  'eye colour': 'eye_color',
}

const BIRTHPLACE = new Set([
  'birthplace',
  'birth place',
  'place of birth',
  'born in',
])

/** Columns a staff row already has. */
const addStaffColumns = (draft: Draft, about: string) => {
  const facts = parseAbout(about)
  for (const field of ['blood_type', 'height'] as const) {
    const outcome = facts[field]
    if (outcome && 'value' in outcome) draft.columns[field] = outcome.value
  }
}

const DEATH = new Set(['date of death', 'died', 'death date', 'death'])

/** A list of short values; a sentence is prose and is left alone. */
const listOf = (kind: string, value: string): string[] => {
  if (kind === 'first_appearance') return [value]
  const parts = splitList(value)
  return parts.every((p) => p.split(' ').length <= 8) ? parts : []
}

const addLine = (draft: Draft, kind: EntityKind, line: Line) => {
  if (DEATH.has(line.label) && kind !== 'character') {
    const date = readDeathDate(line.value)
    if (date) draft.columns.death_date ??= date
    return
  }
  if (kind === 'staff' && BIRTHPLACE.has(line.label)) {
    const place = readValue(line.value)
    if (place) draft.columns.birthplace ??= place
    return
  }
  const column = COLOUR_LABELS[line.label]
  if (column && kind === 'character') {
    const colours = splitList(line.value.replace(/\.$/, '')).filter((c) =>
      COLOURS.test(c)
    )
    if (colours.length)
      draft.columns[column] ??= [...new Set(colours)].slice(0, 3).join(', ')
    return
  }
  const fact = FACT_LABELS[kind]?.[line.label]
  if (!fact) return
  for (const part of listOf(fact, line.value)) {
    const value = (fact === 'agency' ? readAgency : readValue)(part)
    if (value) draft.facts.push({ kind: fact, value, source: 'biography' })
  }
}

export const readBiography = (kind: EntityKind, about: string): Draft => {
  const draft = emptyDraft()
  if (kind === 'staff') addStaffColumns(draft, about)
  for (const line of readLines(about)) {
    // A character's hidden or late lines can spoil or speak of another one.
    if (line.hidden || (kind === 'character' && line.late)) continue
    if (kind === 'staff')
      draft.links.push(...linksFromLine(line.label, line.value))
    addLine(draft, kind, line)
  }
  return draft
}
