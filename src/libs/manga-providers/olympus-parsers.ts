import { parseChapterNumber } from './chapter-number.js'
import { asRecord, asString } from './http.js'

export const OLYMPUS_ORIGIN = 'https://olympusxyz.com'
export const SERIES_SLUG = /^[a-z0-9][a-z0-9-]*$/i
export const CHAPTER_NUMBER_SEGMENT = /^\d+(?:\.\d+)?$/
export type OlympusSeriesType = 'comic' | 'novel'

/** `<seriesSlug>:<chapterNumber>` matching `/api/capitulo/{slug}/{number}`. */
export const CHAPTER_REF = /^([a-z0-9][a-z0-9-]*):(\d+(?:\.\d+)?)$/i
export const NOVEL_SERIES_REF = /^novel:([a-z0-9][a-z0-9-]*)$/i
export const NOVEL_CHAPTER_REF = /^novel:([a-z0-9][a-z0-9-]*):(\d+(?:\.\d+)?)$/i

const MAX_LAST_PAGE = 25

export interface OlympusCatalogHit {
  readonly ref: string
  readonly title: string
}

export interface OlympusChapterEntry {
  readonly ref: string
  readonly number: string
  readonly groupName?: string
}

/** `/api/series/list` -> `{ data: [{ id, name, slug, type }] }`. */
export const parseOlympusCatalog = (
  body: unknown,
  type: OlympusSeriesType = 'comic'
): OlympusCatalogHit[] => {
  const data = asRecord(body)?.data
  if (!Array.isArray(data)) return []
  const hits: OlympusCatalogHit[] = []
  for (const entry of data) {
    const row = asRecord(entry)
    if (asString(row?.type) !== type) continue
    const slug = asString(row?.slug)?.trim()
    const name = asString(row?.name)?.trim()
    if (slug === undefined || name === undefined || name === '') continue
    if (!SERIES_SLUG.test(slug)) continue
    hits.push({ ref: slug, title: name })
  }
  return hits
}

/** `/api/series/{slug}/chapters` -> `{ data: [...], meta: { last_page } }`. */
export const parseOlympusLastPage = (body: unknown): number => {
  const raw = asRecord(asRecord(body)?.meta)?.last_page
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 1) return 1
  return Math.min(Math.floor(raw), MAX_LAST_PAGE)
}

export const parseOlympusChapters = (
  body: unknown,
  slug: string,
  refPrefix = ''
): OlympusChapterEntry[] => {
  if (!SERIES_SLUG.test(slug)) return []
  const data = asRecord(body)?.data
  if (!Array.isArray(data)) return []
  const chapters: OlympusChapterEntry[] = []
  for (const entry of data) {
    const row = asRecord(entry)
    const rawName = asString(row?.name)?.trim()
    if (rawName === undefined || !CHAPTER_NUMBER_SEGMENT.test(rawName)) continue
    const number = parseChapterNumber(rawName)
    if (number === undefined) continue
    const teamName = asString(asRecord(row?.team)?.name)?.trim()
    chapters.push({
      ref: `${refPrefix}${slug}:${rawName}`,
      number,
      ...(teamName === undefined || teamName === ''
        ? {}
        : { groupName: teamName }),
    })
  }
  return chapters
}

/** `/api/capitulo/{slug}/{number}?type=comic` -> `{ chapter: { pages: string[] } }`. */
export const parseOlympusPages = (body: unknown): string[] => {
  const pages = asRecord(asRecord(body)?.chapter)?.pages
  if (!Array.isArray(pages)) return []
  const urls: string[] = []
  for (const entry of pages) {
    const raw = asString(entry)?.trim()
    if (raw === undefined) continue
    try {
      const parsed = new URL(raw)
      if (parsed.protocol === 'https:') urls.push(parsed.toString())
    } catch {
      continue
    }
  }
  return urls
}

const decodeHtmlEntities = (value: string): string =>
  value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#(?:39|x27);/gi, "'")
    .replace(/&#(\d+);/g, (_match, dec: string) => {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })

/** `/api/capitulo/{slug}/{number}?type=novel` -> `{ chapter: { content: html } }`. */
export const parseOlympusNovelText = (body: unknown): string[] => {
  const html = asString(asRecord(asRecord(body)?.chapter)?.content)
  if (html === undefined || html.trim() === '') return []
  const withBreaks = html
    .replace(/<\s*br\s*\/?\s*>/gi, '\n')
    .replace(/<\/\s*(?:p|div|h[1-6])\s*>/gi, '\n')
  const stripped = decodeHtmlEntities(withBreaks.replace(/<[^>]+>/g, ''))
  return stripped
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length > 0)
}
