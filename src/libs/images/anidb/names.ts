/**
 * Order-insensitive name keys. MAL stores "Family, Given", AniDB romaji
 * "Given Family": both fold to the same sorted token list.
 */
const tokens = (name: string): string[] =>
  name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)

const keyOf = (list: string[]): string => [...list].sort().join(' ')

/** Exact tokens, sorted. Empty when the name has no latin letters. */
export const strictNameKey = (name: string): string => keyOf(tokens(name))

const collapseLongVowels = (token: string): string =>
  token.replace(/ou/g, 'o').replace(/oo/g, 'o').replace(/uu/g, 'u')

/** Like the strict key, with long-vowel spellings (ou/oo/uu) collapsed. */
export const looseNameKey = (name: string): string =>
  keyOf(tokens(name).map(collapseLongVowels))
