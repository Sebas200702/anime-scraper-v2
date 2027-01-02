import { decodeHtmlEntities } from '../video-providers/spanish-slug-match.js'
import type { MangaSeriesRef } from './types.js'

export const FREEWEBNOVEL_SITE = 'https://freewebnovel.com'

/** Strictly allow only `/novel/<slug>` series paths. */
export const FREEWEBNOVEL_SERIES_PATH = /^\/novel\/[a-z0-9-]+$/i

/** Strictly allow only `/novel/<slug>/chapter-<id>` chapter paths. */
export const FREEWEBNOVEL_CHAPTER_PATH =
  /^\/novel\/[a-z0-9-]+\/chapter-[a-z0-9.-]+$/i

const SCRIPT_OR_STYLE = /<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi
const HTML_COMMENT = /<!--[\s\S]*?-->/g
const ANY_TAG = /<[^>]+>/g
const PARAGRAPH_TAG = /<p\b[^>]*>([\s\S]*?)<\/p>/gi

const SEARCH_HEADING_LINK =
  /<h3\b[^>]*class=["'][^"']*\btit\b[^"']*["'][^>]*>\s*<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi
const TOTAL_PAGES_ATTR = /id=["']indexListPage["'][^>]*\bdata-total-page=["'](\d+)["']/i
const ID_DATA_UL = /<ul\b[^>]*id=["']idData["'][^>]*>([\s\S]*?)<\/ul>/i
const CHAPTER_ANCHOR = /<a\b([^>]*href=["']([^"']+)["'][^>]*)>([\s\S]*?)<\/a>/gi
const TITLE_ATTR = /\btitle=["']([^"']*)["']/i
const CHAPTER_NUM_IN_PATH = /\/chapter-(\d+(?:[.-]\d+)?)/i

const ARTICLE_OPEN = /<div\b[^>]*id=["']article["'][^>]*>/i
const ARTICLE_END_MARKER =
  /<(?:div|ul)\b[^>]+(?:id=["'](?:readerPageTitle|readerPageCounter|readerPageNav|readerPageComments)["']|class=["'][^"']*\bul-list7\b)/i
const AD_DIV_OPEN = /<div\b[^>]*class=["'][^"']*\breader-ad-skip\b[^"']*["'][^>]*>/i
const DIV_TOKEN = /<\/?div\b[^>]*>/gi

const BOILERPLATE_LINE =
  /\b(?:freewebnovel\.com|read latest chapters at|novelfull|boxnovel)\b/i

const decodeEntities = (raw: string): string =>
  decodeHtmlEntities(
    raw
      .replace(/&nbsp;/gi, ' ')
      .replace(/&#x([0-9a-f]+);/gi, (match, hex: string) => {
        const cp = Number.parseInt(hex, 16)
        return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff
          ? String.fromCodePoint(cp)
          : match
      })
      .replace(/&#(\d+);/g, (match, dec: string) => {
        const cp = Number.parseInt(dec, 10)
        return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff
          ? String.fromCodePoint(cp)
          : match
      })
  )

const cleanText = (raw: string): string =>
  decodeEntities(raw.replace(ANY_TAG, ' '))
    .replace(/\s+/g, ' ')
    .trim()

const stripNoise = (html: string): string =>
  html.replace(HTML_COMMENT, '').replace(SCRIPT_OR_STYLE, '')

const normalizePath = (href: string): string | undefined => {
  const trimmed = href.trim()
  if (trimmed === '') return undefined
  if (trimmed.startsWith('/')) return trimmed.split(/[?#]/, 1)[0]
  try {
    const parsed = new URL(trimmed)
    if (parsed.origin !== FREEWEBNOVEL_SITE) return undefined
    return parsed.pathname
  } catch {
    return undefined
  }
}

/** Removes `<div class="... reader-ad-skip ...">...</div>` blocks accounting for nesting. */
const stripAdDivs = (html: string): string => {
  let result = html
  for (let guard = 0; guard < 100; guard += 1) {
    const match = AD_DIV_OPEN.exec(result)
    if (match === null) break
    const start = match.index
    let depth = 1
    DIV_TOKEN.lastIndex = start + match[0].length
    let end = result.length
    let token: RegExpExecArray | null
    while ((token = DIV_TOKEN.exec(result)) !== null) {
      depth += token[0].startsWith('</') ? -1 : 1
      if (depth === 0) {
        end = token.index + token[0].length
        break
      }
    }
    result = `${result.slice(0, start)}${result.slice(end)}`
  }
  return result
}

export interface FreeWebNovelChapter {
  readonly ref: string
  readonly number: string
  readonly title?: string
}

/** Parses search results HTML from `POST https://freewebnovel.com/search`. */
export const parseFreeWebNovelSearchHits = (html: string): MangaSeriesRef[] => {
  const cleaned = stripNoise(html)
  const seen = new Set<string>()
  const hits: MangaSeriesRef[] = []

  for (const match of cleaned.matchAll(SEARCH_HEADING_LINK)) {
    const path = normalizePath(match[1] ?? '')
    if (path === undefined || !FREEWEBNOVEL_SERIES_PATH.test(path)) continue
    if (seen.has(path)) continue
    const title = cleanText(match[2] ?? '')
    if (title === '') continue
    seen.add(path)
    hits.push({ ref: path, title })
  }

  return hits
}

/** Extracts `data-total-page` from `#indexListPage`, defaulting to 1. */
export const parseFreeWebNovelTotalPages = (html: string): number => {
  const raw = html.match(TOTAL_PAGES_ATTR)?.[1]
  if (raw === undefined) return 1
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1
}

/** Parses chapter links from `<ul id="idData">` on a series page. */
export const parseFreeWebNovelChapters = (
  html: string
): FreeWebNovelChapter[] => {
  const cleaned = stripNoise(html)
  const listHtml = cleaned.match(ID_DATA_UL)?.[1] ?? ''
  if (listHtml === '') return []

  const seen = new Set<string>()
  const chapters: FreeWebNovelChapter[] = []

  for (const match of listHtml.matchAll(CHAPTER_ANCHOR)) {
    const attrs = match[1] ?? ''
    const path = normalizePath(match[2] ?? '')
    if (path === undefined || !FREEWEBNOVEL_CHAPTER_PATH.test(path)) continue
    if (seen.has(path)) continue
    seen.add(path)

    const rawNum = path.match(CHAPTER_NUM_IN_PATH)?.[1]
    const label = cleanText(attrs.match(TITLE_ATTR)?.[1] ?? match[3] ?? '')
    const number = rawNum !== undefined ? rawNum.replace('-', '.') : label
    if (number === '') continue

    chapters.push({
      ref: path,
      number,
      ...(label !== '' ? { title: label } : {}),
    })
  }

  return chapters
}

/** Extracts clean plain-text paragraphs from a FreeWebNovel chapter page. */
export const parseFreeWebNovelText = (html: string): string[] => {
  const open = ARTICLE_OPEN.exec(html)
  if (open === null) return []

  let section = html.slice(open.index + open[0].length)
  const endMatch = ARTICLE_END_MARKER.exec(section)
  if (endMatch !== null) {
    section = section.slice(0, endMatch.index)
  }

  const cleaned = stripAdDivs(stripNoise(section))
  const paragraphs = [...cleaned.matchAll(PARAGRAPH_TAG)]
    .map((match) => cleanText(match[1] ?? ''))
    .filter((line) => line !== '' && !BOILERPLATE_LINE.test(line))

  if (paragraphs.length > 0) return paragraphs

  return decodeEntities(cleaned.replace(ANY_TAG, ''))
    .split(/\r?\n+/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line !== '' && !BOILERPLATE_LINE.test(line))
}
