import { normTitle } from '../../../shared/tmdbCandidate.js'
import type { AnimeInfo } from './types.js'

/**
 * Comparison key: `normTitle` plus "&", a leading article and long vowels.
 * Names in scripts `normTitle` drops would collapse to their digits, so those
 * give no key at all.
 */
export const titleKey = (value: string | null | undefined): string => {
  const raw = (value ?? '')
    .replace(/\s*\((?:19|20)\d\d\)\s*$/, '')
    .replace(/&/g, ' and ')
    .replace(/^the\s+/i, '')
  const key = normTitle(raw.replace(/\bwo\b/gi, 'o'))
    .replace(/ou/g, 'o')
    .replace(/uu/g, 'u')
    .replace(/oo/g, 'o')
  if (key.length < 2) return ''
  if (/^\d+$/.test(key) && /\p{L}/u.test(raw)) return ''
  return key
}

export const keysOf = (names: readonly (string | null)[]): Set<string> =>
  new Set(names.map(titleKey).filter(Boolean))

export const animeNames = (anime: AnimeInfo): string[] =>
  [
    anime.title,
    anime.titleEnglish,
    anime.titleJapanese,
    ...anime.synonyms,
  ].filter((name): name is string => !!name)

/** Season, part, format and year markers at the end of a title. */
const SUFFIX =
  /\s*(?:\((?:tv|ova|ona|movie|\d{4})\)|(?:the\s+)?final\s+season|\d+(?:st|nd|rd|th)\s+season|season\s*\d+|part\s*(?:\d+|[ivx]+)|cour\s*\d+|第?\d+期|\b(?:ii|iii|iv|v|vi|vii)|\b(?:ova|ona|oad|specials?|movie(?:\s*\d+)?|recaps?|picture drama)|\b\d{1,2})\s*$/i

export const stripSuffix = (name: string): string => {
  let current = name.trim()
  for (;;) {
    const next = current
      .replace(SUFFIX, '')
      .replace(/[\s:：\-–—~]+$/, '')
      .trim()
    if (next === current || !titleKey(next)) return current
    current = next
  }
}

/** The part before a subtitle separator ("X: Y", "X - Y", "X ~Y~"). */
export const mainTitle = (name: string): string =>
  stripSuffix(name.split(/\s*[:：~～]\s*|\s+[-–—]\s*/)[0] ?? name)

const words = (value: string): string[] =>
  value
    .normalize('NFKD')
    .toLowerCase()
    .split(/[^a-z0-9぀-ヿ一-龯]+/)
    .filter(Boolean)

/** Every word of `short` opens `long`, word for word. */
export const isWordPrefix = (short: string, long: string): boolean => {
  const a = words(short)
  const b = words(long)
  return (
    a.join('').length >= 4 &&
    a.length < b.length &&
    a.every((word, index) => word === b[index])
  )
}

const bigrams = (key: string) =>
  new Set(Array.from({ length: key.length - 1 }, (_, i) => key.slice(i, i + 2)))

/** Dice coefficient of two keys: catches spelling variants. */
export const similarity = (a: string, b: string): number => {
  const x = bigrams(a)
  const y = bigrams(b)
  if (x.size === 0 || y.size === 0) return 0
  let shared = 0
  for (const gram of x) if (y.has(gram)) shared++
  return (2 * shared) / (x.size + y.size)
}

/** One title extends the other's main title: the same franchise. */
export const sharesStem = (mine: string, theirs: string): boolean => {
  const stem = mainTitle(mine)
  if (titleKey(stem).length < 8 && !/\s/.test(stem.trim())) return false
  return (
    isWordPrefix(stem, theirs) || titleKey(mainTitle(theirs)) === titleKey(stem)
  )
}
