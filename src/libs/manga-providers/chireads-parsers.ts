import { decodeHtmlEntities } from '../video-providers/spanish-slug-match.js'
import type { MangaSeriesRef } from './types.js'

export const CHIREADS_SITE = 'https://chireads.com'

/** Strictly allow only `/category/<section>/<slug>/` series paths (no `..`). */
export const CHIREADS_SERIES_PATH =
  /^\/category\/(?:translatedtales|original)\/(?!.*\.\.)[a-z0-9%._-]+\/?$/i

/** Strictly allow only `/<section>/<slug>/<chapter-slug>/YYYY/MM/DD/` chapter paths. */
export const CHIREADS_CHAPTER_PATH =
  /^\/(?:translatedtales|original)\/(?!.*\.\.)[a-z0-9%._-]+\/[a-z0-9%._-]+\/\d{4}\/\d{2}\/\d{2}\/?$/i

const SCRIPT_OR_STYLE = /<(script|style|ins|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi
const HTML_COMMENT = /<!--[\s\S]*?-->/g
const ANY_TAG = /<[^>]+>/g
const PARAGRAPH_TAG = /<p\b[^>]*>([\s\S]*?)<\/p>/gi

const REFRESH_CARD = /<li\b[^>]*class=["'][^"']*\brefresh-card\b[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi
const ANCHOR_WITH_ARIA =
  /<a\b[^>]*href=["']([^"']+)["'][^>]*aria-label=["']([^"']+)["']/i
const ANCHOR_GENERIC = /<a\b([^>]*href=["']([^"']+)["'][^>]*)>([\s\S]*?)<\/a>/gi
const TITLE_ATTR = /\btitle=["']([^"']*)["']/i
const CHAPTER_LIST_UL =
  /<ul\b[^>]*class=["'][^"']*\bchapter-list\b[^"']*["'][^>]*>([\s\S]*?)<\/ul>/gi
const CHAPTER_NUM_IN_TEXT = /\b(?:chapitre|chapter|chap\.?)\s*(\d+(?:[.,-]\d+)?)/i
const CHAPTER_NUM_IN_PATH = /\/chapitre-(\d+(?:[.-]\d+)?)/i

const CONTENT_OPEN = /<div\b[^>]*id=["']content["'][^>]*>/i
const DIV_TOKEN = /<\/?div\b[^>]*>/gi

const BOILERPLATE_LINE =
  /\b(?:chireads\.com|soutenez le novel sur tipeee|tipeee)\b/i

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
    if (parsed.origin !== CHIREADS_SITE) return undefined
    return parsed.pathname
  } catch {
    return undefined
  }
}

const extractDivInner = (html: string, openRegex: RegExp): string => {
  const open = openRegex.exec(html)
  if (open === null) return ''
  const start = open.index + open[0].length
  let depth = 1
  DIV_TOKEN.lastIndex = start
  let token: RegExpExecArray | null
  while ((token = DIV_TOKEN.exec(html)) !== null) {
    depth += token[0].startsWith('</') ? -1 : 1
    if (depth === 0) {
      return html.slice(start, token.index)
    }
  }
  return html.slice(start)
}

export interface ChireadsChapter {
  readonly ref: string
  readonly number: string
  readonly title?: string
}

/** Parses search results HTML from `GET https://chireads.com/search?name=...`. */
export const parseChireadsSearchHits = (html: string): MangaSeriesRef[] => {
  const cleaned = stripNoise(html)
  const seen = new Set<string>()
  const hits: MangaSeriesRef[] = []

  for (const cardMatch of cleaned.matchAll(REFRESH_CARD)) {
    const card = cardMatch[1] ?? ''
    const linkMatch = card.match(ANCHOR_WITH_ARIA)
    const path = normalizePath(linkMatch?.[1] ?? '')
    if (path === undefined || !CHIREADS_SERIES_PATH.test(path)) continue
    if (seen.has(path)) continue
    const title = cleanText(linkMatch?.[2] ?? '')
    if (title === '') continue
    seen.add(path)
    hits.push({ ref: path, title })
  }

  return hits
}

/** Parses chapter links from `<ul class="chapter-list">` on a Chireads series page. */
export const parseChireadsChapters = (html: string): ChireadsChapter[] => {
  const cleaned = stripNoise(html)
  const seen = new Set<string>()
  const chapters: ChireadsChapter[] = []

  for (const listMatch of cleaned.matchAll(CHAPTER_LIST_UL)) {
    const listHtml = listMatch[1] ?? ''
    for (const match of listHtml.matchAll(ANCHOR_GENERIC)) {
      const attrs = match[1] ?? ''
      const path = normalizePath(match[2] ?? '')
      if (path === undefined || !CHIREADS_CHAPTER_PATH.test(path)) continue
      if (seen.has(path)) continue
      seen.add(path)

      const label = cleanText(attrs.match(TITLE_ATTR)?.[1] ?? match[3] ?? '')
      const numFromLabel = label.match(CHAPTER_NUM_IN_TEXT)?.[1]
      const numFromPath = path.match(CHAPTER_NUM_IN_PATH)?.[1]
      const rawNum = numFromLabel ?? numFromPath
      const number = rawNum !== undefined ? rawNum.replace(/[,-]/g, '.') : label
      if (number === '') continue

      chapters.push({
        ref: path,
        number,
        ...(label !== '' ? { title: label } : {}),
      })
    }
  }

  return chapters
}

/** Extracts clean plain-text paragraphs from a Chireads chapter page. */
export const parseChireadsText = (html: string): string[] => {
  const inner = extractDivInner(html, CONTENT_OPEN)
  if (inner === '') return []

  const cleaned = stripNoise(inner)
  const paragraphs = [...cleaned.matchAll(PARAGRAPH_TAG)]
    .map((match) => cleanText(match[1] ?? ''))
    .filter((line) => line !== '' && !BOILERPLATE_LINE.test(line))

  if (paragraphs.length > 0) return paragraphs

  return decodeEntities(cleaned.replace(ANY_TAG, '\n'))
    .split(/\r?\n+/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line !== '' && !BOILERPLATE_LINE.test(line))
}
