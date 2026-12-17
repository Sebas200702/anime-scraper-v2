/**
 * @module lyric-aligner/official-match
 * Similarity between a transcript line and an official lyric line (pure).
 * ASR mishears sung English ("take it far" for "take the fall"), so a line
 * counts as the same when its text OR its rough pronunciation is close.
 */
import { splitUnits } from './tokens.js'

/**
 * Minimum `lineSimilarity` to replace a transcript line by an official one.
 * Tuned on real cuts: a misheard pair scores 0.83, unrelated lines stay <= 0.5.
 */
export const OFFICIAL_MATCH_THRESHOLD = 0.65
/** Confidence of a transcript line replaced by its official line. */
export const OFFICIAL_CONFIDENCE = 0.6

const MIN_CHARS = 4
const MIN_LENGTH_RATIO = 0.5
const LATIN = /^[\p{Script=Latin}\p{N}\s]*$/u
/** Sounds ASR confuses on sung English, folded to one letter. */
const SOUNDS: [RegExp, string][] = [
  [/ph/g, 'f'],
  [/ck|q|c/g, 'k'],
  [/x/g, 'ks'],
  [/[aeiouh]/g, ''],
  [/[dt]/g, 't'],
  [/[bp]/g, 'p'],
  [/[gk]/g, 'k'],
  [/[vf]/g, 'f'],
  [/[zs]/g, 's'],
  [/[rl]/g, 'l'],
]

/** Lowercase, no accents or punctuation, single spaces. */
export function normalizeText(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** Consonant skeleton of a latin line; other scripts keep their text. */
export function phoneticKey(text: string): string {
  const flat = normalizeText(text).replace(/ /g, '')
  if (!LATIN.test(flat)) return flat
  let key = flat
  for (const [pattern, to] of SOUNDS) key = key.replace(pattern, to)
  return key.replace(/(.)\1+/g, '$1')
}

/** 1 - (edit distance / longest length), in [0, 1]. */
function editSimilarity(a: string, b: string): number {
  const longest = Math.max(a.length, b.length)
  if (longest === 0) return 1
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      row.push(
        Math.min(
          (previous[j] as number) + 1,
          (row[j - 1] as number) + 1,
          (previous[j - 1] as number) + cost
        )
      )
    }
    previous = row
  }
  return 1 - (previous[b.length] as number) / longest
}

/** Dice overlap of the word sets. */
function tokenOverlap(a: string, b: string): number {
  const left = new Set(splitUnits(a).map(normalizeText))
  const right = new Set(splitUnits(b).map(normalizeText))
  const shared = [...left].filter((token) => right.has(token)).length
  return (2 * shared) / Math.max(1, left.size + right.size)
}

/** Best of text, phonetic and token similarity; 0 when lengths differ a lot. */
export function lineSimilarity(a: string, b: string): number {
  const left = normalizeText(a)
  const right = normalizeText(b)
  const [short, long] = [left.length, right.length].sort((x, y) => x - y)
  if (!short || (short as number) / (long as number) < MIN_LENGTH_RATIO)
    return 0
  const text = editSimilarity(left, right)
  if (short < MIN_CHARS) return text
  return Math.max(
    text,
    editSimilarity(phoneticKey(a), phoneticKey(b)),
    tokenOverlap(a, b)
  )
}
