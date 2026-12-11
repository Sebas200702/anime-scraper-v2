import type { MusicPreview } from './preview-types.js'
import {
  MIN_TITLE_SIMILARITY,
  artistSimilarity,
  titleSimilarity,
} from './similarity.js'
import type { MusicLookup } from './types.js'

export interface PreviewHit
  extends Omit<MusicPreview, 'provider' | 'matchScore'> {}

/** Search term shared by the keyless catalogues: title plus first artist. */
export const previewSearchTerm = (lookup: MusicLookup): string =>
  [lookup.title, lookup.artists[0]].filter(Boolean).join(' ')

/** Best hit at or above the title threshold; artist similarity breaks ties. */
export const pickBestPreview = (
  provider: string,
  lookup: MusicLookup,
  hits: readonly PreviewHit[]
): MusicPreview[] => {
  let best: { hit: PreviewHit; score: number; artist: number } | undefined
  for (const hit of hits) {
    const score = titleSimilarity(lookup.title, hit.trackName)
    if (score < MIN_TITLE_SIMILARITY) continue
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
