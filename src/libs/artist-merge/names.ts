/** How two credit names compare. */

const NOTE =
  /\b(?:eps?\.?\s*\d|episodes?|ver(?:sion|\.)|edition|remaster(?:ed)?|tv size|op\s*\d*$|ed\s*\d*$)/i
const NATIVE_ONLY = /^[^A-Za-z]+$/

export const fold = (s: string): string =>
  s
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')

const LONG_VOWELS: [string, string][] = [
  ['ou', 'o'],
  ['oo', 'o'],
  ['uu', 'u'],
  ['aa', 'a'],
  ['ee', 'e'],
  ['ii', 'i'],
  ['oh', 'o'],
]

/** Romanizations of one name (Shouta, Shōta, Shota) are one. */
export const romaji = (s: string): string =>
  LONG_VOWELS.reduce((out, [a, b]) => out.replaceAll(a, b), fold(s))

/** Keys that ignore word order and punctuation. */
export const nameKeys = (name: string): string[] => {
  const words = name
    .split(/[\s,・]+/)
    .filter((w) => fold(w))
    .map(romaji)
  return [romaji(name), words.sort().join('')].filter(Boolean)
}

export const sameName = (a: string, b: string): boolean => {
  const other = new Set(nameKeys(b))
  return nameKeys(a).some((k) => other.has(k))
}

export interface Parsed {
  /** The name without a note that names the same artist. */
  base: string
  /** A native form written in parentheses; it needs a match of its own. */
  native: string | null
}

export const parseName = (name: string): Parsed => {
  const match = /^(.*?)\s*[(（]([^()（）]*)[)）]\s*$/.exec(name)
  if (!match?.[1]) return { base: name, native: null }
  const [, base, inner = ''] = match as unknown as [string, string, string]
  const cv = /^\s*cv\s*[:.：]?\s*(.+)$/i.exec(inner)?.[1]
  if (cv) return { base: sameName(base, cv) ? base : name, native: null }
  if (NATIVE_ONLY.test(inner)) return { base, native: inner.trim() }
  return { base: NOTE.test(inner) ? base : name, native: null }
}

const COLLAB =
  /\s+(?:feat\.?|ft\.|featuring|with|x|×|and|vs\.?)\s+|\s*[&＆,、/]\s*/i

/** The artists a collaboration credit names; one part means no credit. */
const words = (name: string) =>
  name
    .split(/[\s,・]+/)
    .filter((w) => fold(w))
    .map(romaji)

/** One of the two is a single word the other one has among several. */
export const barePart = (a: string, b: string): boolean => {
  const [short = [], long = []] = [words(a), words(b)].sort(
    (x, y) => x.length - y.length
  )
  return short.length === 1 && long.length > 1 && long.includes(short[0]!)
}

const FEATURING = /^(.*?)\s*[(（]\s*(?:feat\.?|ft\.|featuring)\s+(.*)[)）]\s*$/i

/** The name before a trailing parenthesis, whatever it says. */
export const outerName = (name: string): string =>
  /^(.*?)\s*[(（].*[)）]\s*$/.exec(name)?.[1] || name

export const creditParts = (name: string): string[] => {
  const guest = FEATURING.exec(name)
  if (guest) {
    const [, host = '', others = ''] = guest
    return [host, ...creditParts(others.replace(/\s+from\s+.*$/i, ''))]
  }
  if (/[(（]\s*cv/i.test(name)) return [name]
  return name
    .split(COLLAB)
    .map((p) => p.trim())
    .filter(Boolean)
}
