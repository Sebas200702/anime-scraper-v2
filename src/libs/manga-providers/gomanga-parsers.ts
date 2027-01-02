import { decodeHtmlEntities } from '../video-providers/spanish-slug-match.js'
import { parseChapterNumber } from './chapter-number.js'

export const GOMANGA_ORIGIN = 'https://www.go-mangax.com'
export const GOMANGA_SLUG = /^[a-z0-9][a-z0-9-]*$/i
export const GOMANGA_CHAPTER_PATH = /^\/[^"<>?#\s]+$/

export interface GoMangaSearchHit {
  readonly ref: string
  readonly title: string
}

export interface GoMangaChapterEntry {
  readonly ref: string
  readonly number: string
}

const SKIP_SLUG = new Set([
  'category',
  'genre',
  'genres',
  'manga',
  'az-list',
  'bookmark',
  'wp-content',
  'wp-json',
  'feed',
])

export const parseGoMangaSearchHits = (html: string): GoMangaSearchHit[] => {
  const hits: GoMangaSearchHit[] = []
  const seen = new Set<string>()
  const re =
    /<div[^>]+class="[^"]*\bbsx\b[^"]*"[\s\S]{0,300}?<a[^>]+href="https:\/\/www\.go-mangax\.com\/([a-z0-9][a-z0-9-]*)\/?"[^>]+title="([^"]+)"/gi
  for (const match of html.matchAll(re)) {
    const slug = match[1]?.trim()
    const rawTitle = match[2]?.trim()
    if (
      slug === undefined ||
      rawTitle === undefined ||
      !GOMANGA_SLUG.test(slug) ||
      SKIP_SLUG.has(slug.toLowerCase()) ||
      seen.has(slug)
    ) {
      continue
    }
    const title = decodeHtmlEntities(rawTitle).replace(/\s+/g, ' ').trim()
    if (title === '') continue
    seen.add(slug)
    hits.push({ ref: slug, title })
  }
  return hits
}

export const parseGoMangaChapters = (
  html: string,
  slug: string
): GoMangaChapterEntry[] => {
  if (!GOMANGA_SLUG.test(slug)) return []
  const chapters: GoMangaChapterEntry[] = []
  const seen = new Set<string>()
  const re =
    /<a[^>]+href="https:\/\/www\.go-mangax\.com(\/[^"<>?#\s]+)"[^>]*>/gi
  const lowerSlug = slug.toLowerCase()
  for (const match of html.matchAll(re)) {
    const path = match[1]?.trim()
    if (path === undefined || seen.has(path)) continue
    if (!path.toLowerCase().startsWith(`/${lowerSlug}-`)) continue
    const decoded = (() => {
      try {
        return decodeURIComponent(path)
      } catch {
        return path
      }
    })()
    const numMatch = /(?:ตอนที่|chapter|ch|ep)[-\s]*(\d+(?:\.\d+)?)/i.exec(decoded)
      ?? /-(\d+(?:\.\d+)?)\/?$/.exec(decoded)
    const number =
      numMatch?.[1] !== undefined ? parseChapterNumber(numMatch[1]) : undefined
    if (number === undefined) continue
    seen.add(path)
    chapters.push({ ref: path, number })
  }
  return chapters
}

export const parseGoMangaPages = (html: string): string[] => {
  const tsMatch = /ts_reader\.run\(\s*(\{[\s\S]*?\})\s*\)/i.exec(html)
  if (tsMatch?.[1] !== undefined) {
    try {
      const parsed = JSON.parse(tsMatch[1]) as {
        sources?: Array<{ images?: unknown[] }>
      }
      const images = parsed?.sources?.[0]?.images
      if (Array.isArray(images)) {
        const urls = images.filter(
          (u): u is string =>
            typeof u === 'string' &&
            (u.startsWith('https://') || u.startsWith('http://'))
        )
        if (urls.length > 0) return urls
      }
    } catch {
      // fall through
    }
  }
  return []
}
