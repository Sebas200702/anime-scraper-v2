/** Name normalization and classification of `artist` rows. */

const DIACRITICS = /[\u0300-\u036f]/g
const SEPARATORS = /[^a-z0-9\u3040-\u30ff\u4e00-\u9faf]+/

/** Words of a name: no parentheses, no macrons, long vowels folded. */
export const nameTokens = (value: string | null | undefined): string[] =>
  (value ?? '')
    .normalize('NFKD')
    .replace(DIACRITICS, '')
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .split(SEPARATORS)
    .filter(Boolean)
    .map((t) => t.replace(/ou/g, 'o').replace(/uu/g, 'u').replace(/oo/g, 'o'))

/** Order-insensitive key ("Family, Given" equals "Given Family"). */
export const nameKey = (value: string | null | undefined): string =>
  nameTokens(value).sort().join(' ')

export type ArtistKind =
  | 'single'
  | 'placeholder'
  | 'character_cv'
  | 'feat'
  | 'multi'

export const artistKind = (name: string): ArtistKind => {
  if (/^[\s?？\-_.]*$/.test(name)) return 'placeholder'
  if (/^(unknown|various( artists)?|n\/a|none|tba)$/i.test(name.trim()))
    return 'placeholder'
  if (/\bCV\b|CV[.:：]|\bVo\.|声[:：]/i.test(name)) return 'character_cv'
  if (/\bfeat\b|\bfeaturing\b|\bft\./i.test(name)) return 'feat'
  const base = name.replace(/\([^()]*(\([^()]*\))*[^()]*\)/g, '')
  if (/ & | and | x | × |,|、| \+ | with | \/ |／|＆/i.test(base))
    return 'multi'
  return 'single'
}
