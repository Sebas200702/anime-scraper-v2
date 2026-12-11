/**
 * Name comparison for the AniList staff mapping. MAL stores `Family, Given`
 * and AniList `Given Family`, so names are compared as normalized token sets.
 */

const PAREN = /\(([^)]*)\)/g

/** Lowercase, accent-free, punctuation-free, sorted token set ('' if empty). */
export const normalizeName = (name: string): string => {
  const tokens = name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ')
    .filter(Boolean)
  return [...new Set(tokens)].sort().join(' ')
}

/**
 * Keys for a list of spellings. A spelling such as `Mayumi Abe (阿部真弓)`
 * yields the whole, the text outside and the text inside the parentheses.
 */
export const nameKeys = (names: string[]): Set<string> => {
  const keys = new Set<string>()
  for (const name of names) {
    const parts = [name, name.replace(PAREN, ' ')]
    for (const match of name.matchAll(PAREN)) parts.push(match[1] ?? '')
    for (const part of parts) {
      const key = normalizeName(part)
      if (key) keys.add(key)
    }
  }
  return keys
}

export const sharesKey = (a: Set<string>, b: Set<string>): boolean => {
  for (const key of a) if (b.has(key)) return true
  return false
}

/** `Portuguese (BR)` and `Portuguese` compare equal; null becomes ''. */
export const languageKey = (language: string | null | undefined): string =>
  (language ?? '')
    .split('(')[0]!
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .trim()
    .toLowerCase()
