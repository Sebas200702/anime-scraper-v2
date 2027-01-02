import { decodeHtmlEntities } from '../video-providers/spanish-slug-match.js'
import type { MangaSeriesRef } from './types.js'

export const READNOVELFULL_SITE = 'https://readnovelfull.com'

/** Strictly allow only `/<slug>.html` series paths (single segment). */
export const READNOVELFULL_SERIES_PATH = /^\/[a-z0-9-]+\.html$/i

/** Strictly allow only `/<slug>/<chapter>.html` chapter paths. */
export const READNOVELFULL_CHAPTER_PATH =
  /^\/[a-z0-9-]+\/[a-z0-9._-]+\.html$/i

const SCRIPT_OR_STYLE = /<(script|style|ins|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi
const HTML_COMMENT = /<!--[\s\S]*?-->/g
const ANY_TAG = /<[^>]+>/g
const PARAGRAPH_TAG = /<p\b[^>]*>([\s\S]*?)<\/p>/gi

const SEARCH_HEADING_LINK =
  /<h3\b[^>]*class=["'][^"']*\bnovel-title\b[^"']*["'][^>]*>\s*<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi
const NOVEL_ID_ATTR = /\bdata-novel-id=["'](\d+)["']/i
const CHAPTER_ANCHOR = /<a\b([^>]*href=["']([^"']+)["'][^>]*)>([\s\S]*?)<\/a>/gi
const TITLE_ATTR = /\btitle=["']([^"']*)["']/i
const CHAPTER_NUM_IN_PATH = /\/chapter-(\d+(?:[.-]\d+)?)/i

const CONTENT_OPEN = /<div\b[^>]*id=["']chr-content["'][^>]*>/i
const CONTENT_END_MARKER =
  /<(?:hr\b[^>]*class=["'][^"']*\bchr-end\b|div\b[^>]*id=["']chr-nav-bottom["'])/i
const AD_DIV_OPEN =
  /<div\b[^>]*class=["'][^"']*(?:\bads?\b|\bgoogle-auto-placed\b|\bpubadx\b)[^"']*["'][^>]*>/i
const DIV_TOKEN = /<\/?div\b[^>]*>/gi

const BOILERPLATE_LINE =
  /\b(?:readnovelfull\.com|readnovelfull|read latest chapters at|novelfull)\b/i
const SEPARATOR_ONLY = /^[-–—_*=.~\s]+$/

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
  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//')) return undefined
    return trimmed.split(/[?#]/, 1)[0]
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.origin !== READNOVELFULL_SITE) return undefined
    return parsed.pathname
  } catch {
    return undefined
  }
}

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

export interface ReadNovelFullChapter {
  readonly ref: string
  readonly number: string
  readonly title?: string
}

/** Parses search results HTML from `GET https://readnovelfull.com/novel-list/search?keyword=...`. */
export const parseReadNovelFullSearchHits = (
  html: string
): MangaSeriesRef[] => {
  const cleaned = stripNoise(html)
  const seen = new Set<string>()
  const hits: MangaSeriesRef[] = []

  for (const match of cleaned.matchAll(SEARCH_HEADING_LINK)) {
    const path = normalizePath(match[1] ?? '')
    if (path === undefined || !READNOVELFULL_SERIES_PATH.test(path)) continue
    if (seen.has(path)) continue
    const title = cleanText(match[2] ?? '')
    if (title === '') continue
    seen.add(path)
    hits.push({ ref: path, title })
  }

  return hits
}

/** Extracts `data-novel-id` from a ReadNovelFull series page. */
export const parseReadNovelFullNovelId = (html: string): string | undefined => {
  const id = html.match(NOVEL_ID_ATTR)?.[1]
  return id !== undefined && /^\d+$/.test(id) ? id : undefined
}

/** Parses chapter links from `GET /ajax/chapter-archive?novelId=...`. */
export const parseReadNovelFullChapters = (
  html: string
): ReadNovelFullChapter[] => {
  const cleaned = stripNoise(html)
  const seen = new Set<string>()
  const chapters: ReadNovelFullChapter[] = []

  for (const match of cleaned.matchAll(CHAPTER_ANCHOR)) {
    const attrs = match[1] ?? ''
    const path = normalizePath(match[2] ?? '')
    if (path === undefined || !READNOVELFULL_CHAPTER_PATH.test(path)) continue
    if (seen.has(path)) continue
    seen.add(path)

    const label = cleanText(attrs.match(TITLE_ATTR)?.[1] ?? match[3] ?? '')
    const rawNum = path.match(CHAPTER_NUM_IN_PATH)?.[1]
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

/** Extracts clean plain-text paragraphs from a ReadNovelFull chapter page. */
export const parseReadNovelFullText = (html: string): string[] => {
  const open = CONTENT_OPEN.exec(html)
  if (open === null) return []

  let section = html.slice(open.index + open[0].length)
  const endMatch = CONTENT_END_MARKER.exec(section)
  if (endMatch !== null) {
    section = section.slice(0, endMatch.index)
  }

  const cleaned = stripAdDivs(stripNoise(section))
  const paragraphs = [...cleaned.matchAll(PARAGRAPH_TAG)]
    .map((match) => cleanText(match[1] ?? ''))
    .filter(
      (line) =>
        line !== '' && !SEPARATOR_ONLY.test(line) && !BOILERPLATE_LINE.test(line)
    )

  if (paragraphs.length > 0) return paragraphs

  return decodeEntities(cleaned.replace(ANY_TAG, '\n'))
    .split(/\r?\n+/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(
      (line) =>
        line !== '' && !SEPARATOR_ONLY.test(line) && !BOILERPLATE_LINE.test(line)
    )
}
