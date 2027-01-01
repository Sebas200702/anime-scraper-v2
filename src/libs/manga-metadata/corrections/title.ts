const ENTITIES: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&quot;': '"',
  '&#39;': "'",
  '&#039;': "'",
  '&lt;': '<',
  '&gt;': '>',
}
/** Uploader notes, not words of the title. */
const END_NOTE = /\s*[[(](?:the )?end[\])]\s*$/i
const VERSION_NOTE = /^v\d+\s*:\s*/i
const CREDIT =
  /\b(?:joint|collab\w*)\s+with\b.*\bscans?\b|https?:\/\/|discord\.gg/i
const CHAPTER_PREFIX = /^(?:chapter|chap|ch)\b[.\s]*(\d+(?:\.\d+)?)[a-z]?\s*/i
const SEPARATOR = /^[:.+–—-]\s*/
/** What is left of `Chapter 3 (decensored)` or `Chapter 280 Fixed`. */
const NOTE_ONLY = /^(?:\([^)]*\)|\[[^\]]*\]|fixed|redo|uncensored|decensored)$/i
/** `001-020`: the range of chapters an upload bundles. */
const RANGE = /^0\d+\s*[-–]\s*\d+$/

/**
 * The title as published, without what uploaders add around it.
 *
 * @returns `null` when nothing but the number or a note is left: the reader
 * shows the chapter number, which says the same
 */
export const cleanTitle = (title: string, number: string): string | null => {
  let text = title
    .replace(/&(?:amp|quot|lt|gt|#0?39);/g, (entity) => ENTITIES[entity] ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(VERSION_NOTE, '')
  const prefix = CHAPTER_PREFIX.exec(text)
  // Another number is part of the title, or a mistake we cannot settle.
  if (prefix && Number(prefix[1]) === Number(number)) {
    text = text.slice(prefix[0].length).replace(SEPARATOR, '')
    if (NOTE_ONLY.test(text)) return null
  }
  text = text.replace(END_NOTE, '').trim()
  const isNumber =
    /^\d+(?:\.\d+)?$/.test(text) && Number(text) === Number(number)
  if (text === '' || isNumber || RANGE.test(text) || CREDIT.test(text))
    return null
  return /^["'#:.]$|^["'\s]+$/.test(text) ? null : text
}
