import { parseChapterNumber } from './chapter-number.js'

export const XIAOWAZ_SITE = 'https://xiaowaz.fr'
export const XIAOWAZ_SERIES_PATH =
  /^\/series-(?:en-cours|terminees)\/[a-z0-9][a-z0-9-]*\/?$/i
export const XIAOWAZ_CHAPTER_PATH = /^\/articles\/[a-z0-9][a-z0-9-]*\/?$/i

export interface XiaoWazSearchHit {
  readonly ref: string
  readonly title: string
}

export interface XiaoWazChapterEntry {
  readonly ref: string
  readonly number: string
  readonly title?: string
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

export const parseXiaoWazSearchHits = (html: string): XiaoWazSearchHit[] => {
  const hits: XiaoWazSearchHit[] = []
  const seen = new Set<string>()
  const re =
    /<a[^>]+href="(?:https?:\/\/xiaowaz\.fr)?(\/series-(?:en-cours|terminees)\/[a-z0-9][a-z0-9-]*\/?)"[^>]*>([\s\S]*?)<\/a>/gi
  for (const match of html.matchAll(re)) {
    const rawPath = match[1]?.trim()
    const rawLabel = match[2] ?? ''
    if (rawPath === undefined || !XIAOWAZ_SERIES_PATH.test(rawPath)) continue
    const normalizedPath = rawPath.endsWith('/') ? rawPath : `${rawPath}/`
    if (seen.has(normalizedPath)) continue
    const title = decodeHtmlEntities(rawLabel.replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim()
    if (title === '') continue
    seen.add(normalizedPath)
    hits.push({ ref: normalizedPath, title })
  }
  return hits
}

export const parseXiaoWazChapters = (html: string): XiaoWazChapterEntry[] => {
  const chapters: XiaoWazChapterEntry[] = []
  const seen = new Set<string>()
  const re =
    /<a[^>]+href="(?:https?:\/\/xiaowaz\.fr)?(\/articles\/([a-z0-9][a-z0-9-]*)\/?)"[^>]*>([\s\S]*?)<\/a>/gi
  for (const match of html.matchAll(re)) {
    const rawPath = match[1]?.trim()
    const slug = match[2]?.trim()
    if (rawPath === undefined || slug === undefined) continue
    if (slug.toLowerCase() === 'category') continue
    if (!XIAOWAZ_CHAPTER_PATH.test(rawPath)) continue
    const normalizedPath = rawPath.endsWith('/') ? rawPath : `${rawPath}/`
    if (seen.has(normalizedPath)) continue
    const title = decodeHtmlEntities((match[3] ?? '').replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim()
    const number =
      parseChapterNumber(title) ??
      parseChapterNumber(slug.replace(/-/g, ' '))
    if (number === undefined) continue
    seen.add(normalizedPath)
    chapters.push({
      ref: normalizedPath,
      number,
      ...(title !== '' ? { title } : {}),
    })
  }
  return chapters
}

export const parseXiaoWazText = (html: string): string[] => {
  const startMatch =
    /<div[^>]*class="[^"]*entry-content[^"]*"[^>]*>/i.exec(html)
  if (startMatch === null || startMatch.index === undefined) return []
  const slice = html.slice(startMatch.index + startMatch[0].length)
  const endIdx = slice.search(
    /<div[^>]*class="[^"]*(?:sharedaddy|jp-relatedposts|post-tags|comments)[^"]*"/i
  )
  const scope = (endIdx >= 0 ? slice.slice(0, endIdx) : slice)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/gi, ' ')

  const paragraphs: string[] = []
  for (const match of scope.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
    const raw = match[1] ?? ''
    const text = decodeHtmlEntities(raw.replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim()
    if (text.length === 0) continue
    paragraphs.push(text)
  }
  return paragraphs
}
