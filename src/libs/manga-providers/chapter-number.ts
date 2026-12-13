import { MAX_CHAPTER_NUMBER } from './constants.js'

const CHAPTER_WORD =
  /^(?:chapter|chapitre|chap\.?|ch\.?|cap[ií]tulo|capitolo|cap\.?|kapitel|bab)\s*/i
const LEADING_NUMBER = /^(\d{1,6})(?:[.,](\d+))?(?![\d.,]*\d)/

/**
 * Extracts an exact decimal chapter number (`'10'`, `'10.5'`) from a label
 * such as `232`, `Chapter 10.5` or `Capítulo 7 : Title`.
 *
 * @remarks
 * Returns `undefined` for anything that cannot be numbered with certainty
 * (extras like `Special 3`, volumes, oneshots, more than two fraction
 * digits): the chapter is dropped, never guessed.
 */
export const parseChapterNumber = (label: string): string | undefined => {
  const body = label.trim().replace(CHAPTER_WORD, '')
  const match = LEADING_NUMBER.exec(body)
  if (match === null) return undefined
  const [, whole, fraction] = match
  if (fraction !== undefined && fraction.length > 2) return undefined
  const value = Number(fraction === undefined ? whole : `${whole}.${fraction}`)
  if (!Number.isFinite(value) || value > MAX_CHAPTER_NUMBER) return undefined
  return String(value)
}
