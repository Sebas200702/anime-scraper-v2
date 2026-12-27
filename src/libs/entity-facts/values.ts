/** Checks and cleaning of single values. */
import type { Draft } from '../../types/entityFacts.js'

export const emptyDraft = (): Draft => ({
  columns: {},
  facts: [],
  ids: [],
  links: [],
})

const NUMBER = /^[1-9]\d{0,9}$/

/** Bare ids only, one format per source; anything else is dropped. */
export const ID_FORMATS: Record<string, RegExp> = {
  imdb: /^nm\d{7,8}$/,
  tmdb: NUMBER,
  musicbrainz: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  vgmdb: NUMBER,
  ann: NUMBER,
  bgm: NUMBER,
  anidb: NUMBER,
  discogs: NUMBER,
  vndb: /^s[1-9]\d*$/,
  spotify: /^[0-9A-Za-z]{22}$/,
  anilist: NUMBER,
  fandom: /^[a-z0-9.-]+:[^\s/?#][^\s?#]*$/,
  wikidata: /^Q[1-9]\d*$/,
}

export const checkExternalId = (
  source: string,
  value: string
): string | null => (ID_FORMATS[source]?.test(value) ? value : null)

export const MAX_LENGTH = 120

const EMPTY = /^(?:unknown|none|n\/?a|secret|private|\?+|-+|tba)$/i
const FORMER = /\b(?:former(?:ly)?|previous(?:ly)?|until|ex-)\b|元/i

/** A label of the next line, glued to the value. */
const GLUED = /\s*(?:Height|Weight)\s*:.*$/
/** A remark that says the value is not the present one. */
const PAST =
  /[(（][^()（）]*\b(?:formally|formerly|former|past|previous(?:ly)?|retired|final affiliation|before the start)\b[^()（）]*[)）]/i
const PRESENT = /\s*[(（](?:current(?:ly)?|present)[)）]/gi

const unpaired = (value: string) => {
  const straight = (value.match(/"/g)?.length ?? 0) % 2 === 1
  const curly =
    (value.match(/“/g)?.length ?? 0) !== (value.match(/”/g)?.length ?? 0)
  const marks = [straight ? '"' : '', curly ? '“”' : ''].join('')
  return marks ? value.replace(new RegExp(`[${marks}]`, 'g'), '') : value
}

/** A stored or parsed value without its stray marks; null when not current. */
export const tidyValue = (raw: string): string | null => {
  const value = unpaired(raw.replace(GLUED, '').replace(PRESENT, ''))
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.,;:]+$/, '')
  return !value || PAST.test(value) ? null : value
}

/** A short present-tense value, or null. */
export const readValue = (raw: string): string | null => {
  const value = tidyValue(raw)
  if (!value || value.length > MAX_LENGTH || EMPTY.test(value)) return null
  // A question mark inside a value is a fact nobody is sure of.
  if (value.includes('?')) return null
  return FORMER.test(value) || /https?:|www\.|\[|\]/i.test(value) ? null : value
}

const DOMAIN = /^@|\.(?:com|jp|net|co|ne|info|org|tokyo|love|wixsite)\b/i

/** A social handle or a web domain standing where a name should. */
export const isHandle = (value: string): boolean =>
  !/\s/.test(value) &&
  (DOMAIN.test(value) || (/[a-z]/.test(value) && value === value.toLowerCase()))

const ADDRESS =
  /〒|\d{3}-\d{4}|\b(?:street|avenue|chome|-ku|-shi|prefecture|building|floor|tokyo \d)\b|\d+-\d+-\d+/i
const NOT_A_COMPANY = /^(?:free(?:lance)?|independent|unaffiliated|retired)\b/i

/** A company name, never an address. */
export const readAgency = (raw: string): string | null => {
  const value = readValue(raw)
  if (!value || ADDRESS.test(value) || NOT_A_COMPANY.test(value)) return null
  if (isHandle(value)) return null
  return value.split(' ').length > 8 ? null : value
}

const NON_LATIN = /[^\P{L}\p{Script=Latin}]/u

/** A name in its own script. */
export const isNativeScript = (value: string): boolean => NON_LATIN.test(value)

export const fold = (value: string): string =>
  value
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
