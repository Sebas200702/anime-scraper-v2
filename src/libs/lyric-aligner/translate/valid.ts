/**
 * @module lyric-aligner/translate/valid
 * A line translation is only worth storing when it is a real translation:
 * not empty and, for a source in another language, not the source itself.
 */

/** Vocalisations that read the same in every language. */
const INTERJECTIONS = new Set(
  'la na oh ooh ah aah ha hey yeah yea woah whoa uh mm hmm yo ay ey da doo wo oi eh hoo huh'.split(
    ' '
  )
)

/** Lowercase letters and digits only: case and punctuation do not count. */
export function normalizeText(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** True when the line has nothing to translate (no letters, one word, `la la`). */
export function isUntranslatable(source: string): boolean {
  const words = normalizeText(source).split(' ').filter(Boolean)
  if (words.length <= 1) return true
  return words.every((word) => INTERJECTIONS.has(word))
}

/**
 * True when `text` is acceptable as the `target` translation of `source`
 * (`songLang` is the language of the song; a Latin line of a romaji song
 * is NOT English).
 */
export function isValidTranslation(
  source: string,
  text: string | undefined,
  target: string,
  songLang: string
): boolean {
  if (!source.trim()) return true
  const value = (text ?? '').trim()
  if (!value) return false
  if (target === songLang) return true
  if (normalizeText(value) !== normalizeText(source)) return true
  return isUntranslatable(source)
}
