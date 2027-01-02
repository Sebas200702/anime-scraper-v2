import { decodeHtmlEntities } from '../video-providers/spanish-slug-match.js'
import type { MangaSeriesRef } from './types.js'

export const TSUNDOKU_SITE = 'https://tsundoku.com.br'

/** Strictly allow only `/manga/<slug>/` series paths (no `..`). */
export const TSUNDOKU_SERIES_PATH =
  /^\/manga\/(?!.*\.\.)[a-z0-9-]+\/?$/i

/** Strictly allow only single-segment chapter paths (no `/manga/`, no `..`). */
export const TSUNDOKU_CHAPTER_PATH =
  /^\/(?!manga\/)(?!.*\.\.)[a-z0-9-]+\/?$/i

const SCRIPT_OR_STYLE = /<(script|style|ins|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi
const HTML_COMMENT = /<!--[\s\S]*?-->/g
const ANY_TAG = /<[^>]+>/g
const PARAGRAPH_TAG = /<p\b[^>]*>([\s\S]*?)<\/p>/gi

const BSX_BLOCK = /<div\b[^>]*class=["'][^"']*\bbsx\b[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi
const NOVEL_LABEL = /class=["'][^"']*\bnovelabel\b/i
const ANCHOR_WITH_TITLE =
  /<a\b[^>]*href=["']([^"']+)["'][^>]*title=["']([^"']+)["']/i

const CHAPTERLIST_OPEN = /<div\b[^>]*id=["']chapterlist["'][^>]*>/i
const CHAPTER_ANCHOR = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi
const CHAPTER_NUM_SPAN =
  /<span\b[^>]*class=["'][^"']*\bchapternum\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
const VOL_CAP_PATTERN =
  /vol\.?\s*(\d+)\s*[-–—]\s*cap\.?\s*(\d+(?:[.,]\d+)?)/i
const CAP_ONLY_PATTERN = /(?:cap\.?|chapter|cap[íi]tulo)\s*(\d+(?:[.,]\d+)?)/i

const READERAREA_OPEN = /<div\b[^>]*id=["']readerarea["'][^>]*>/i
const READERAREA_END_MARKER = /<div\b[^>]*class=["'][^"']*\bchnav\b/i
const DIV_TOKEN = /<\/?div\b[^>]*>/gi

const BOILERPLATE_LINE =
  /\b(?:tsundoku\.com\.br|tsundoku tradu[çc][õo]es|apoia\.?se)\b/i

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
    if (parsed.origin !== TSUNDOKU_SITE) return undefined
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

export interface TsundokuChapter {
  readonly ref: string
  readonly number: string
  readonly title?: string
}

/**
 * Parses search results HTML from `GET https://tsundoku.com.br/?s=...`.
 * Only returns entries explicitly tagged with `<span class="novelabel">` so
 * manga/manhwa entries are never mixed into the `text` provider.
 */
export const parseTsundokuSearchHits = (html: string): MangaSeriesRef[] => {
  const cleaned = stripNoise(html)
  const seen = new Set<string>()
  const hits: MangaSeriesRef[] = []

  for (const match of cleaned.matchAll(BSX_BLOCK)) {
    const card = match[1] ?? ''
    if (!NOVEL_LABEL.test(card)) continue
    const linkMatch = card.match(ANCHOR_WITH_TITLE)
    const path = normalizePath(linkMatch?.[1] ?? '')
    if (path === undefined || !TSUNDOKU_SERIES_PATH.test(path)) continue
    if (seen.has(path)) continue
    const title = cleanText(linkMatch?.[2] ?? '')
    if (title === '') continue
    seen.add(path)
    hits.push({ ref: path, title })
  }

  return hits
}

const extractChapterNumber = (label: string): string => {
  const volCap = label.match(VOL_CAP_PATTERN)
  if (volCap?.[1] !== undefined && volCap[2] !== undefined) {
    return `${volCap[1]}.${volCap[2].replace(',', '.')}`
  }
  const capOnly = label.match(CAP_ONLY_PATTERN)?.[1]
  if (capOnly !== undefined) {
    return capOnly.replace(',', '.')
  }
  return label
}

/** Parses chapter links from `<div id="chapterlist">` on a Tsundoku novel page. */
export const parseTsundokuChapters = (html: string): TsundokuChapter[] => {
  const cleaned = stripNoise(html)
  const listHtml = extractDivInner(cleaned, CHAPTERLIST_OPEN)
  if (listHtml === '') return []

  const seen = new Set<string>()
  const chapters: TsundokuChapter[] = []

  for (const match of listHtml.matchAll(CHAPTER_ANCHOR)) {
    const path = normalizePath(match[1] ?? '')
    if (path === undefined || !TSUNDOKU_CHAPTER_PATH.test(path)) continue
    if (seen.has(path)) continue
    seen.add(path)

    const inner = match[2] ?? ''
    const spanText = inner.match(CHAPTER_NUM_SPAN)?.[1]
    const label = cleanText(spanText ?? inner)
    const number = extractChapterNumber(label)
    if (number === '') continue

    chapters.push({
      ref: path,
      number,
      ...(label !== '' ? { title: label } : {}),
    })
  }

  return chapters
}

/** Extracts clean plain-text paragraphs from a Tsundoku novel chapter page. */
export const parseTsundokuText = (html: string): string[] => {
  const open = READERAREA_OPEN.exec(html)
  if (open === null) return []

  let section = html.slice(open.index + open[0].length)
  const endMatch = READERAREA_END_MARKER.exec(section)
  if (endMatch !== null) {
    section = section.slice(0, endMatch.index)
  }

  const cleaned = stripNoise(section)
  const paragraphs = [...cleaned.matchAll(PARAGRAPH_TAG)]
    .map((match) => cleanText(match[1] ?? ''))
    .filter((line) => line !== '' && !BOILERPLATE_LINE.test(line))

  if (paragraphs.length > 0) return paragraphs

  return decodeEntities(cleaned.replace(ANY_TAG, '\n'))
    .split(/\r?\n+/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line !== '' && !BOILERPLATE_LINE.test(line))
}
