import { decodeHtmlEntities } from '../video-providers/spanish-slug-match.js'
import { parseChapterNumber } from './chapter-number.js'

export interface NovelCoolSearchHit {
  /** Series path, e.g. `/novel/Chainsaw-Man.html`. */
  readonly ref: string
  readonly title: string
}

export interface NovelCoolChapterEntry {
  /** Chapter path without trailing slash, e.g. `/chapter/Ch-210/13645299`. */
  readonly path: string
  readonly number: string
  readonly title?: string
}

const BOOK_ITEM = '<div class="book-item"'
const BOOK_TYPE = /book-type book-type-([a-z]+)/
const HIT_LINK =
  /<a href="https:\/\/[a-z]+\.novelcool\.com(\/novel\/[^"\s]+\.html)" title="([^"]*)"/
const CHAPTER_LINK =
  /href="https:\/\/[a-z]+\.novelcool\.com(\/chapter\/[^"\s]+)"/
const CHAPTER_OPTION =
  /<option\s+value="https:\/\/[a-z]+\.novelcool\.com(\/chapter\/[^"\s/]+\/\d+)(?:\/|\.html)"\s*(?:selected(?:="[^"]*")?)?\s*>([^<]*)<\/option>/g
const BATCH_OPTION = /<option\s+value="[^"]*\/\d+-\d+-(\d+)\.html"/g
const READER_IMAGE = /<img\b[^>]*\bclass="mangaread-manga-pic[^"]*"[^>]*>/g
const IMAGE_SRC = /\b(?:data-src|src)="(https:\/\/[^"]+)"/
const LABEL_PREFIX =
  /^(?:chapter|chapitre|chap\.?|ch\.?|cap[ií]tulo|capitolo|cap\.?|kapitel)\s*\d+(?:[.,]\d+)?\s*[:\-–.]?\s*/i

/** Manga hits only: an explicit non-manga type (e.g. novel) is skipped. */
export const parseSearchHits = (html: string): NovelCoolSearchHit[] =>
  html
    .split(BOOK_ITEM)
    .slice(1)
    .flatMap((chunk) => {
      const type = BOOK_TYPE.exec(chunk)?.[1]
      if (type !== undefined && type !== 'manga') return []
      const match = HIT_LINK.exec(chunk)
      if (match?.[1] === undefined || match[2] === undefined) return []
      return [{ ref: match[1], title: decodeHtmlEntities(match[2]) }]
    })

/** Any real chapter link of a series page (the list itself is ad-wrapped). */
export const parseAnyChapterPath = (html: string): string | undefined =>
  CHAPTER_LINK.exec(html)?.[1]

/** Every chapter of the series, from the reader's chapter `<select>`. */
export const parseChapterOptions = (html: string): NovelCoolChapterEntry[] => {
  const seen = new Set<string>()
  const entries: NovelCoolChapterEntry[] = []
  for (const [, path, rawLabel] of html.matchAll(CHAPTER_OPTION)) {
    if (path === undefined || seen.has(path)) continue
    const label = decodeHtmlEntities(rawLabel ?? '').trim()
    const number = parseChapterNumber(label)
    if (number === undefined) continue
    seen.add(path)
    const title = label.replace(LABEL_PREFIX, '').trim()
    entries.push({
      path,
      number,
      ...(title !== '' && title !== label ? { title } : {}),
    })
  }
  return entries
}

/** Number of 10-image batches the reader offers for a chapter. */
export const parseBatchCount = (html: string): number =>
  Math.max(
    1,
    ...[...html.matchAll(BATCH_OPTION)].map(([, batch]) => Number(batch))
  )

export const parseReaderImages = (html: string): string[] =>
  [...html.matchAll(READER_IMAGE)].flatMap(([tag]) => {
    const url = IMAGE_SRC.exec(tag)?.[1]
    return url === undefined ? [] : [decodeHtmlEntities(url)]
  })
