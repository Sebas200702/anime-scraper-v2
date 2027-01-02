import { decodeHtmlEntities } from '../video-providers/spanish-slug-match.js'
import { parseChapterNumber } from './chapter-number.js'
import { asRecord } from './http.js'

export const ANIMESAMA_ORIGIN = 'https://anime-sama.tv'
export const ANIMESAMA_SCAN_API = `${ANIMESAMA_ORIGIN}/s2/scans/get_nb_chap_et_img.php`
export const ANIMESAMA_SCANS_BASE = `${ANIMESAMA_ORIGIN}/s2/scans`

export const SERIES_SLUG = /^[a-z0-9][a-z0-9_-]*$/i
export const SCAN_PATH = /^scan[a-z0-9_-]*\/[a-z0-9_-]+$/i
const CHAPTER_KEY = /^[0-9]+(?:\.[0-9]+)?$/
const MAX_OEUVRE_LENGTH = 200
const MAX_PAGES = 500

const CARD_SPLIT = /<div\b[^>]*\bclass="[^"]*\bas-carte-oeuvre\b[^"]*"[^>]*>/gi
const DATA_URL_ATTR = /\bdata-url=["']\/catalogue\/([a-z0-9][a-z0-9_-]*)\/?["']/i
const DATA_NOM_ATTR = /\bdata-nom=["']([^"']+)["']/i
const SCAN_BADGE = /\bas-badge-scan\b/i

const JS_BLOCK_COMMENT = /\/\*[\s\S]*?\*\//g
const JS_LINE_COMMENT = /(^|[^:\\])\/\/[^\r\n]*/gm
const PANNEAU_SCAN = /panneauScan\(\s*(['"])[^'"]*\1\s*,\s*(['"])([^'"]+)\2\s*\)/g
const TITRE_OEUVRE = /\bid=["']titreOeuvre["'][^>]*>([^<]+)</i

export interface AnimeSamaSearchHit {
  readonly ref: string
  readonly title: string
}

export interface AnimeSamaChapter {
  readonly ref: string
  readonly number: string
  readonly pageCount: number
}

export interface DecodedAnimeSamaChapterRef {
  readonly chapter: string
  readonly oeuvre: string
}

/** Ensures a scan folder name cannot traverse paths or inject query/hash tokens. */
export const isSafeOeuvreName = (value: string): boolean => {
  if (value.length === 0 || value.length > MAX_OEUVRE_LENGTH) return false
  if (value.includes('..')) return false
  return !/[\\/?#\0-\x1f]/.test(value)
}

/** Encodes `(oeuvre, chapter)` into an opaque provider chapter ref. */
export const encodeAnimeSamaChapterRef = (
  oeuvre: string,
  chapter: string
): string => `${chapter}:${encodeURIComponent(oeuvre)}`

/** Strictly decodes and validates a chapter ref produced by `listChapters`. */
export const decodeAnimeSamaChapterRef = (
  ref: string
): DecodedAnimeSamaChapterRef | undefined => {
  const sep = ref.indexOf(':')
  if (sep <= 0 || sep === ref.length - 1) return undefined
  const chapter = ref.slice(0, sep)
  if (!CHAPTER_KEY.test(chapter)) return undefined
  let oeuvre: string
  try {
    oeuvre = decodeURIComponent(ref.slice(sep + 1))
  } catch {
    return undefined
  }
  if (!isSafeOeuvreName(oeuvre)) return undefined
  return { chapter, oeuvre }
}

const isValidPageCount = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= 1 &&
  value <= MAX_PAGES

export const parseAnimeSamaSearchHits = (
  html: string
): AnimeSamaSearchHit[] => {
  const matches = [...html.matchAll(CARD_SPLIT)]
  const seen = new Set<string>()
  const hits: AnimeSamaSearchHit[] = []

  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i]
    if (match === undefined) continue
    const openTag = match[0]
    const start = match.index ?? 0
    const end = matches[i + 1]?.index ?? html.length
    const cardChunk = html.slice(start, end)
    if (!SCAN_BADGE.test(cardChunk)) continue

    const slug = DATA_URL_ATTR.exec(openTag)?.[1]
    const rawTitle = DATA_NOM_ATTR.exec(openTag)?.[1]
    if (slug === undefined || rawTitle === undefined) continue
    if (!SERIES_SLUG.test(slug) || seen.has(slug)) continue

    const title = decodeHtmlEntities(rawTitle).trim()
    if (!title) continue
    seen.add(slug)
    hits.push({ ref: slug, title })
  }

  return hits
}

export const parseAnimeSamaScanPaths = (html: string): string[] => {
  const stripped = html
    .replace(JS_BLOCK_COMMENT, '')
    .replace(JS_LINE_COMMENT, '$1')
  const seen = new Set<string>()
  const paths: string[] = []

  for (const [, , , rawPath] of stripped.matchAll(PANNEAU_SCAN)) {
    const path = rawPath?.replace(/^\/+|\/+$/g, '')
    if (path === undefined || !SCAN_PATH.test(path) || seen.has(path)) continue
    seen.add(path)
    paths.push(path)
  }

  return paths.sort((a, b) => {
    const score = (p: string) => {
      if (p.toLowerCase() === 'scan/vf') return 0
      if (p.toLowerCase().endsWith('/vf')) return 1
      return 2
    }
    return score(a) - score(b)
  })
}

export const parseAnimeSamaScanTitle = (html: string): string | undefined => {
  const raw = TITRE_OEUVRE.exec(html)?.[1]
  if (raw === undefined) return undefined
  const title = decodeHtmlEntities(raw).trim()
  return isSafeOeuvreName(title) ? title : undefined
}

export const parseAnimeSamaChapters = (
  body: unknown,
  oeuvre: string
): AnimeSamaChapter[] => {
  if (!isSafeOeuvreName(oeuvre)) return []
  const record = asRecord(body)
  if (!record) return []

  const seen = new Set<string>()
  const chapters: AnimeSamaChapter[] = []
  for (const [rawKey, rawCount] of Object.entries(record)) {
    if (!CHAPTER_KEY.test(rawKey) || !isValidPageCount(rawCount)) continue
    const number = parseChapterNumber(rawKey)
    if (number === undefined || seen.has(number)) continue
    seen.add(number)
    chapters.push({
      ref: encodeAnimeSamaChapterRef(oeuvre, rawKey),
      number,
      pageCount: rawCount,
    })
  }
  return chapters
}

export const parseAnimeSamaPages = (
  body: unknown,
  oeuvre: string,
  chapter: string
): string[] => {
  if (!isSafeOeuvreName(oeuvre) || !CHAPTER_KEY.test(chapter)) return []
  const count = asRecord(body)?.[chapter]
  if (!isValidPageCount(count)) return []

  const encodedOeuvre = encodeURIComponent(oeuvre)
  const encodedChapter = encodeURIComponent(chapter)
  const pages: string[] = []
  for (let i = 1; i <= count; i += 1) {
    pages.push(`${ANIMESAMA_SCANS_BASE}/${encodedOeuvre}/${encodedChapter}/${i}.jpg`)
  }
  return pages
}
