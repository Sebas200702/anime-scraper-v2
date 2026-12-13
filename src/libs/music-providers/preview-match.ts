import type { MusicPreview } from './preview-types.js'
import {
  MIN_TITLE_SIMILARITY,
  artistSimilarity,
  titleSimilarity,
} from './similarity.js'
import {
  isKanaOnly,
  kanaKey,
  nativeTitle,
  romajiToHiragana,
} from './title-normalize.js'
import type { MusicLookup } from './types.js'

export interface PreviewHit extends Omit<
  MusicPreview,
  'provider' | 'matchScore'
> {}

/** A romaji title equal to a kana hit title is as good as an exact match. */
const KANA_SCORE = 0.95
/** Duration-only match against an artist's own tracks: lowest accepted score. */
const DURATION_SCORE = MIN_TITLE_SIMILARITY
const DURATION_TOLERANCE_MS = 3_000
const MIN_ARTIST_SIMILARITY = 0.5

/** Search term shared by the keyless catalogues: title plus first artist. */
export const previewSearchTerm = (lookup: MusicLookup): string =>
  [lookup.title, lookup.artists[0]].filter(Boolean).join(' ')

/**
 * Ordered, de-duplicated queries: the original (romanized) one first, then
 * the original-script title, then artist-first and title-only variants.
 */
export const previewSearchTerms = (lookup: MusicLookup): string[] => {
  const artist = lookup.artists[0] ?? ''
  const native = nativeTitle(lookup.title)
  const terms = [
    previewSearchTerm(lookup),
    ...(native ? [`${native} ${artist}`.trim(), native] : []),
    `${artist} ${lookup.title}`.trim(),
    lookup.title,
  ]
  return [...new Set(terms.filter((term) => term !== ''))]
}

/** Title score of a hit: direct, against the native title, or through kana. */
export const scoreHit = (lookup: MusicLookup, hit: PreviewHit): number => {
  let score = titleSimilarity(lookup.title, hit.trackName)
  const native = nativeTitle(lookup.title)
  if (native) score = Math.max(score, titleSimilarity(native, hit.trackName))
  if (isKanaOnly(hit.trackName)) {
    const ours = kanaKey(romajiToHiragana(lookup.title))
    if (ours !== '' && ours === kanaKey(hit.trackName)) {
      score = Math.max(score, KANA_SCORE)
    }
  }
  return score
}

const DERIVATIVE =
  /\b(?:cover|karaoke|tribute|originally performed|instrumental)\b/iu

const CJK = /[぀-ヿ㐀-鿿]/u

/**
 * A title match only counts for the right performer: the artist must resemble
 * ours, except a native-script artist name (cannot be compared to romaji) on a
 * near-exact title. Covers / karaoke versions never stand in for the original.
 */
const isAcceptable = (
  lookup: MusicLookup,
  hit: PreviewHit,
  score: number
): boolean => {
  if (DERIVATIVE.test(hit.trackName) && !DERIVATIVE.test(lookup.title)) {
    return false
  }
  if (lookup.artists.length === 0 || hit.artistName === '') return true
  if (
    artistSimilarity(lookup.artists, hit.artistName) >= MIN_ARTIST_SIMILARITY
  ) {
    return true
  }
  return CJK.test(hit.artistName) && score >= KANA_SCORE
}

/** Best hit at or above the title threshold; artist similarity breaks ties. */
export const pickBestPreview = (
  provider: string,
  lookup: MusicLookup,
  hits: readonly PreviewHit[]
): MusicPreview[] => {
  let best: { hit: PreviewHit; score: number; artist: number } | undefined
  for (const hit of hits) {
    const score = scoreHit(lookup, hit)
    if (score < MIN_TITLE_SIMILARITY || !isAcceptable(lookup, hit, score)) {
      continue
    }
    const artist = artistSimilarity(lookup.artists, hit.artistName)
    if (
      !best ||
      score > best.score ||
      (score === best.score && artist > best.artist)
    ) {
      best = { hit, score, artist }
    }
  }
  return best ? [{ provider, ...best.hit, matchScore: best.score }] : []
}

/**
 * Last resort over one artist's own tracks: accept only the single track whose
 * length is within a few seconds of ours. Two candidates are ambiguous.
 */
export const pickByDuration = (
  provider: string,
  lookup: MusicLookup,
  hits: readonly PreviewHit[]
): MusicPreview[] => {
  const wanted = lookup.durationMs
  if (wanted === undefined) return []
  const near = hits.filter(
    (hit) =>
      hit.durationMs !== undefined &&
      Math.abs(hit.durationMs - wanted) <= DURATION_TOLERANCE_MS &&
      artistSimilarity(lookup.artists, hit.artistName) >= MIN_ARTIST_SIMILARITY
  )
  const [only] = near
  return near.length === 1 && only
    ? [{ provider, ...only, matchScore: DURATION_SCORE }]
    : []
}
