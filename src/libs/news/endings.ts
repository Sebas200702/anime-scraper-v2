/**
 * How far a series goes. "Ends with its 8th volume" ends the series; "the 8th
 * volume is released" ends nothing.
 */
import { ORDINAL, numberOf } from './ordinals.js'

const ENDS =
  '(?:ends?|ended|ending|concludes?|concluded|concluding|wraps? up|finish(?:es|ed)?)'
const LAST_VOLUME = new RegExp(
  `\\b${ENDS}\\b(?<what>[^.;]{0,40}?) (?:with|in|at) (?:its |the )?(?:(?<n>${ORDINAL}) (?:and final )?volume|volume (?<v>\\d{1,3}))\\b|` +
    `\\b(?<f>${ORDINAL}) and final volume\\b`,
  'i'
)
const LAST_CHAPTER = new RegExp(
  `\\b(?<n>${ORDINAL}) and (?:final|last) chapter\\b`,
  'i'
)

export const lastVolumeIn = (text: string) => {
  const g = LAST_VOLUME.exec(text)?.groups
  const volume = numberOf(g?.n ?? g?.v ?? g?.f)
  return volume
    ? { volume, isMainStory: /\bmain story\b/i.test(g?.what ?? '') }
    : undefined
}

export const lastChapterIn = (text: string): number | undefined =>
  numberOf(LAST_CHAPTER.exec(text)?.groups?.n)
