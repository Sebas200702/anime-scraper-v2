import { parseChapterNumber } from './chapter-number.js'

export const NOVELBIN_SITE = 'https://novelbin.com'
export const NOVELBIN_ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36'
export const NOVELBIN_SLUG = /^[a-z0-9][a-z0-9-]*$/i
export const NOVELBIN_CHAPTER_REF =
  /^([a-z0-9][a-z0-9-]*):([a-z0-9][a-z0-9._-]*)$/i

export interface NovelBinSearchHit {
  readonly ref: string
  readonly title: string
}

export interface NovelBinChapterEntry {
  readonly ref: string
  readonly number: string
  readonly title?: string
}

const WATERMARK = /\b(?:novelbin|readnovelfull)\b/i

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

export const parseNovelBinSearchHits = (html: string): NovelBinSearchHit[] => {
  const hits: NovelBinSearchHit[] = []
  const seen = new Set<string>()
  const re =
    /<h3[^>]*class="[^"]*novel-title[^"]*"[^>]*>\s*<a[^>]+href="(?:https?:\/\/novelbin\.com)?\/b\/([^"/?#]+)\/?(?:\?[^"]*)?"[^>]*title="([^"]+)"/gi
  for (const match of html.matchAll(re)) {
    const slug = match[1]?.trim()
    const rawTitle = match[2]
    if (slug === undefined || rawTitle === undefined) continue
    if (!NOVELBIN_SLUG.test(slug) || seen.has(slug)) continue
    const title = decodeHtmlEntities(rawTitle).replace(/\s+/g, ' ').trim()
    if (title === '') continue
    seen.add(slug)
    hits.push({ ref: slug, title })
  }
  return hits
}

const stripVolumePrefix = (label: string): string =>
  label.replace(/^(?:vol(?:ume)?\.?\s*\d+\s*[-–:\s]+)/i, '').trim()

export const parseNovelBinChapters = (
  html: string,
  seriesSlug: string
): NovelBinChapterEntry[] => {
  if (!NOVELBIN_SLUG.test(seriesSlug)) return []
  const chapters: NovelBinChapterEntry[] = []
  const seen = new Set<string>()
  const re =
    /<a[^>]+href="(?:https?:\/\/novelbin\.com)?\/b\/([^"/?#]+)\/([^"/?#]+)\/?(?:\?[^"]*)?"[^>]*title="([^"]*)"/gi
  for (const match of html.matchAll(re)) {
    const slug = match[1]?.trim()
    const chSlug = match[2]?.trim()
    if (slug === undefined || chSlug === undefined) continue
    if (slug.toLowerCase() !== seriesSlug.toLowerCase()) continue
    const ref = `${seriesSlug}:${chSlug}`
    if (!NOVELBIN_CHAPTER_REF.test(ref) || seen.has(ref)) continue
    const title = decodeHtmlEntities(match[3] ?? '')
      .replace(/\s+/g, ' ')
      .trim()
    const number =
      parseChapterNumber(title) ??
      parseChapterNumber(stripVolumePrefix(title)) ??
      parseChapterNumber(chSlug.replace(/-/g, ' ')) ??
      parseChapterNumber(stripVolumePrefix(chSlug.replace(/-/g, ' ')))
    if (number === undefined) continue
    seen.add(ref)
    chapters.push({
      ref,
      number,
      ...(title !== '' ? { title } : {}),
    })
  }
  return chapters
}

export const parseNovelBinText = (html: string): string[] => {
  const startMatch =
    /<div[^>]*id="(?:chr-content|chapter-content)"[^>]*>/i.exec(html)
  if (startMatch === null || startMatch.index === undefined) return []
  const slice = html.slice(startMatch.index + startMatch[0].length)
  const endIdx = slice.search(
    /<div[^>]*class="[^"]*(?:chr-nav|chapter-nav|ads|comment|report)[^"]*"/i
  )
  const scope = (endIdx >= 0 ? slice.slice(0, endIdx) : slice)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<ins\b[^>]*>[\s\S]*?<\/ins>/gi, ' ')
    .replace(/<div[^>]*class="[^"]*ads[^"]*"[^>]*>[\s\S]*?<\/div>/gi, ' ')

  const paragraphs: string[] = []
  for (const match of scope.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
    const raw = match[1] ?? ''
    const text = decodeHtmlEntities(raw.replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim()
    if (text.length === 0 || WATERMARK.test(text)) continue
    paragraphs.push(text)
  }
  return paragraphs
}
