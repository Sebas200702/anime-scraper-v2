import { parseChapterNumber } from './chapter-number.js'
import { asRecord, asString } from './http.js'

export const NOVELMANIA_SITE = 'https://novelmania.com.br'
export const NOVELMANIA_SLUG = /^[a-z0-9][a-z0-9-]*$/i
export const NOVELMANIA_CHAPTER_REF =
  /^([a-z0-9][a-z0-9-]*):([a-z0-9][a-z0-9-]*)$/i

export interface NovelManiaSearchHit {
  readonly ref: string
  readonly title: string
}

export interface NovelManiaChapterEntry {
  readonly ref: string
  readonly number: string
  readonly title?: string
}

export const parseNovelManiaSearchHits = (
  body: unknown,
  allowAdult = false
): NovelManiaSearchHit[] => {
  const data = asRecord(body)?.data
  if (!Array.isArray(data)) return []
  const hits: NovelManiaSearchHit[] = []
  for (const entry of data) {
    const row = asRecord(entry)
    const slug = asString(row?.slug)?.trim()
    const title = asString(row?.title)?.trim()
    if (slug === undefined || title === undefined || title === '') continue
    if (!NOVELMANIA_SLUG.test(slug)) continue
    if (!allowAdult && row?.adultContent === true) continue
    hits.push({ ref: slug, title })
  }
  return hits
}

export const parseNovelManiaChapters = (
  body: unknown,
  seriesSlug: string
): NovelManiaChapterEntry[] => {
  if (!NOVELMANIA_SLUG.test(seriesSlug)) return []
  const data = asRecord(body)?.data
  if (!Array.isArray(data)) return []
  const chapters: NovelManiaChapterEntry[] = []
  for (const entry of data) {
    const row = asRecord(entry)
    const chSlug = asString(row?.slug)?.trim()
    if (chSlug === undefined || !NOVELMANIA_SLUG.test(chSlug)) continue
    const title = asString(row?.title)?.trim()
    const longTitle = asString(row?.longTitle)?.trim()
    const position = row?.position
    const number =
      (title !== undefined ? parseChapterNumber(title) : undefined) ??
      (longTitle !== undefined ? parseChapterNumber(longTitle) : undefined) ??
      (typeof position === 'number' && Number.isFinite(position) && position > 0
        ? String(position)
        : undefined)
    if (number === undefined) continue
    chapters.push({
      ref: `${seriesSlug}:${chSlug}`,
      number,
      ...(title !== undefined && title !== '' ? { title } : {}),
    })
  }
  return chapters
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

export const parseNovelManiaText = (html: string): string[] => {
  const articleMatch = /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(html)
  const scope = articleMatch?.[1] ?? html
  const cleaned = scope
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<header\b[^>]*>[\s\S]*?<\/header>/gi, ' ')
    .replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/gi, ' ')

  const paragraphs: string[] = []
  for (const match of cleaned.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
    const raw = match[1] ?? ''
    const text = decodeHtmlEntities(raw.replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim()
    if (text.length === 0) continue
    paragraphs.push(text)
  }
  return paragraphs
}
