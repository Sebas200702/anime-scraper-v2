import { MAX_CHAPTER_NUMBER } from './constants.js'

const CHAPTER_WORD =
  /^(?:chuong|chapter|chapitre|chap\.?|ch\.?|cap[ií]tulo|capitolo|capitolul?|cap\.?|kapitel|bab|глава|гл\.?|bölüm|bolum|rozdzial|ตอนที่|ตอน|الفصل|فصل|fejezet)\s*/iu

const foldChapterLabel = (raw: string): string =>
  raw
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u01b0\u01af]/g, 'u')
    .replace(/[\u01a1\u01a0]/g, 'o')
    .replace(/[\u0111\u0110]/g, 'd')
    .replace(/[\u0142\u0141]/g, 'l')
const CJK_CHAPTER = /^第\s*(\d{1,6})(?:[.,](\d+))?\s*[話话回章]/
const KO_CHAPTER = /^(\d{1,6})(?:[.,](\d+))?\s*화\b/
const LEADING_NUMBER = /^(\d{1,6})(?:[.,](\d+))?(?![\d.,]*\d)/

const toChapterString = (
  whole: string | undefined,
  fraction: string | undefined
): string | undefined => {
  if (whole === undefined) return undefined
  if (fraction !== undefined && fraction.length > 2) return undefined
  const value = Number(fraction === undefined ? whole : `${whole}.${fraction}`)
  if (!Number.isFinite(value) || value > MAX_CHAPTER_NUMBER) return undefined
  return String(value)
}

/**
 * Extracts an exact decimal chapter number (`'10'`, `'10.5'`) from a label
 * such as `232`, `Chapter 10.5`, `Capítulo 7 : Title`, `Глава 12`, `第10話` or `5화`.
 *
 * @remarks
 * Returns `undefined` for anything that cannot be numbered with certainty
 * (extras like `Special 3`, volumes, oneshots, more than two fraction
 * digits): the chapter is dropped, never guessed.
 */
export const parseChapterNumber = (label: string): string | undefined => {
  const trimmed = label.trim().normalize('NFC')
  const cjk = CJK_CHAPTER.exec(trimmed)
  if (cjk !== null) return toChapterString(cjk[1], cjk[2])
  const ko = KO_CHAPTER.exec(trimmed)
  if (ko !== null) return toChapterString(ko[1], ko[2])
  const folded = foldChapterLabel(trimmed)
  // `CHAPTER_WORD` matches after Vietnamese/Polish diacritics fold to ASCII.
  const body = folded.replace(CHAPTER_WORD, '')
  const match = LEADING_NUMBER.exec(body)
  if (match === null) return undefined
  return toChapterString(match[1], match[2])
}
