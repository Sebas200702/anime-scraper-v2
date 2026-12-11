import { normalizeText } from '../../utils/normalize.js'

/** Minimum title similarity for a provider hit to count as the same track. */
export const MIN_TITLE_SIMILARITY = 0.6

const BRACKETED = /\([^)]*\)|\[[^\]]*\]|（[^）]*）|【[^】]*】|<[^>]*>/gu
const NON_WORD = /[^\p{L}\p{N}]+/gu

const compact = (value: string): string =>
  normalizeText(value).replaceAll(NON_WORD, '')

/** Bracketed suffixes ("(TV stretch)", "[Remastered]") never decide a match. */
const comparable = (value: string): string => {
  const stripped = compact(normalizeText(value).replaceAll(BRACKETED, ' '))
  return stripped === '' ? compact(value) : stripped
}

const bigrams = (value: string): Map<string, number> => {
  const counts = new Map<string, number>()
  const chars = [...value]
  for (let i = 0; i < chars.length - 1; i++) {
    const pair = `${chars[i]}${chars[i + 1]}`
    counts.set(pair, (counts.get(pair) ?? 0) + 1)
  }
  return counts
}

/** Dice coefficient over character bigrams of the normalized titles, 0..1. */
export const titleSimilarity = (a: string, b: string): number => {
  const left = comparable(a)
  const right = comparable(b)
  if (left === '' || right === '') return 0
  if (left === right) return 1
  const leftPairs = bigrams(left)
  const rightPairs = bigrams(right)
  let shared = 0
  for (const [pair, count] of leftPairs) {
    shared += Math.min(count, rightPairs.get(pair) ?? 0)
  }
  const total =
    [...leftPairs.values()].reduce((s, n) => s + n, 0) +
    [...rightPairs.values()].reduce((s, n) => s + n, 0)
  return total === 0 ? 0 : (2 * shared) / total
}

/** Best similarity between the known artists and a candidate's artist name. */
export const artistSimilarity = (
  artists: readonly string[],
  candidate: string
): number =>
  artists.reduce(
    (best, name) => Math.max(best, titleSimilarity(name, candidate)),
    0
  )
