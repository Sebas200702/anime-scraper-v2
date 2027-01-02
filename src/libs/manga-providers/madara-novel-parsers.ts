import { parseChapterNumber } from './chapter-number.js'

export interface MadaraNovelSearchHit {
  readonly ref: string
  readonly title: string
}

export interface MadaraNovelChapterEntry {
  readonly ref: string
  readonly number: string
  readonly title?: string
}

export const SAFE_MADARA_PATH = /^\/[^\s"'<>?#]+$/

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

const stripTags = (raw: string): string =>
  decodeHtmlEntities(raw.replace(/<[^>]+>/g, ''))
    .replace(/\s+/g, ' ')
    .trim()

const stripVolumePrefix = (label: string): string =>
  label.replace(/^(?:vol(?:ume|umen)?\.?\s*\d+\s*[-–:\s]+)/i, '').trim()

const extractEmbeddedChapterNumber = (label: string): string | undefined => {
  const match =
    /(?:^|[\s–\-:])(?:cap[ií]tulo|chapter|cap\.?|ch\.?)\s*(\d+(?:\.\d+)?)\b/i.exec(
      label
    )
  return match?.[1] !== undefined ? parseChapterNumber(match[1]) : undefined
}

export const normalizeSameOriginPath = (
  rawUrl: string,
  origin: string
): string | undefined => {
  try {
    const base = new URL(origin)
    const parsed = new URL(rawUrl, base)
    if (parsed.origin !== base.origin) return undefined
    const path = parsed.pathname
    if (!SAFE_MADARA_PATH.test(path) || path.includes('..')) return undefined
    return path
  } catch {
    return undefined
  }
}

export const parseMadaraSearchHits = (
  html: string,
  origin: string
): MadaraNovelSearchHit[] => {
  const hits: MadaraNovelSearchHit[] = []
  const seen = new Set<string>()
  const re =
    /<(?:div|h3|h4)[^>]*class="[^"]*(?:post-title|\bh4\b)[^"]*"[^>]*>[\s\S]{0,240}?<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi
  for (const match of html.matchAll(re)) {
    const rawHref = match[1]
    const rawLabel = match[2] ?? ''
    if (rawHref === undefined) continue
    const ref = normalizeSameOriginPath(rawHref, origin)
    if (ref === undefined || ref === '/' || seen.has(ref)) continue
    const title = stripTags(rawLabel)
    if (title === '') continue
    seen.add(ref)
    hits.push({ ref, title })
  }
  return hits
}

const collectChaptersFromHtml = (
  scope: string,
  origin: string,
  seen: Set<string>,
  out: MadaraNovelChapterEntry[]
): void => {
  const re = /<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi
  for (const match of scope.matchAll(re)) {
    const rawHref = match[1]
    const rawLabel = match[2] ?? ''
    if (rawHref === undefined) continue
    const ref = normalizeSameOriginPath(rawHref, origin)
    if (ref === undefined || ref === '/' || seen.has(ref)) continue
    const title = stripTags(rawLabel)
    const slug = ref.split('/').filter(Boolean).at(-1) ?? ''
    const slugLabel = slug.replace(/-/g, ' ')
    const number =
      parseChapterNumber(title) ??
      parseChapterNumber(stripVolumePrefix(title)) ??
      parseChapterNumber(slugLabel) ??
      parseChapterNumber(stripVolumePrefix(slugLabel)) ??
      extractEmbeddedChapterNumber(title) ??
      extractEmbeddedChapterNumber(slugLabel)
    if (number === undefined) continue
    seen.add(ref)
    out.push({
      ref,
      number,
      ...(title !== '' ? { title } : {}),
    })
  }
}

export const parseMadaraChapters = (
  html: string,
  origin: string
): MadaraNovelChapterEntry[] => {
  const seen = new Set<string>()
  const chapters: MadaraNovelChapterEntry[] = []

  // Standard Madara chapter list items
  for (const match of html.matchAll(
    /<li[^>]*class="[^"]*wp-manga-chapter[^"]*"[^>]*>([\s\S]*?)<\/li>/gi
  )) {
    collectChaptersFromHtml(match[1] ?? '', origin, seen, chapters)
  }
  if (chapters.length > 0) return chapters

  // List Category Posts plugin (used by TuNovelaLigera)
  for (const match of html.matchAll(
    /<ul[^>]*class="[^"]*lcp_catlist[^"]*"[^>]*>([\s\S]*?)<\/ul>/gi
  )) {
    collectChaptersFromHtml(match[1] ?? '', origin, seen, chapters)
  }
  if (chapters.length > 0) return chapters

  // Generic same-origin fallback
  collectChaptersFromHtml(html, origin, seen, chapters)
  return chapters
}

export const parseMadaraNovelText = (html: string): string[] => {
  const startMatch =
    /<div[^>]*class="(?:[^"]*\s)?reading-content(?:\s[^"]*)?"[^>]*>/i.exec(
      html
    ) ??
    /<div[^>]*class="(?:[^"]*\s)?text-left(?:\s[^"]*)?"[^>]*>/i.exec(html) ??
    /<div[^>]*class="(?:[^"]*\s)?entry-content(?:\s[^"]*)?"[^>]*>/i.exec(html)
  if (startMatch === null || startMatch.index === undefined) return []
  const slice = html.slice(startMatch.index + startMatch[0].length)
  const endIdx = slice.search(
    /<div[^>]*class="[^"]*(?:nav-links|entry-meta|comments-area|wp-post-navigation)[^"]*"|<div[^>]*id="comments"/i
  )
  const scope = (endIdx >= 0 ? slice.slice(0, endIdx) : slice)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<ins\b[^>]*>[\s\S]*?<\/ins>/gi, ' ')
    .replace(/<div[^>]*class="[^"]*ads[^"]*"[^>]*>[\s\S]*?<\/div>/gi, ' ')

  const paragraphs: string[] = []
  for (const match of scope.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
    const text = stripTags(match[1] ?? '')
    if (text.length === 0) continue
    paragraphs.push(text)
  }
  return paragraphs
}
