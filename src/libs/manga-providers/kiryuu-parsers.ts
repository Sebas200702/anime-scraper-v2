import { parseChapterNumber } from './chapter-number.js'
import { asRecord, asString } from './http.js'

export const KIRYUU_ORIGIN = 'https://v8.kiryuu.to'
export const KIRYUU_SLUG = /^[a-z0-9][a-z0-9-]*$/i
export const KIRYUU_CHAPTER_REF =
  /^([a-z0-9][a-z0-9-]*):([a-z0-9][a-z0-9._-]*)$/i

export interface KiryuuSearchHit {
  readonly ref: string
  readonly title: string
}

export interface KiryuuChapterEntry {
  readonly ref: string
  readonly number: string
}

const SKIP_IMAGE_RE = /logo|icon|avatar|cover|thumbnail|banner|\bads?\b/i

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

export const parseKiryuuSearchHits = (body: unknown): KiryuuSearchHit[] => {
  if (!Array.isArray(body)) return []
  const hits: KiryuuSearchHit[] = []
  const seen = new Set<string>()
  for (const entry of body) {
    const row = asRecord(entry)
    const slug = asString(row?.slug)?.trim()
    const rendered = asString(asRecord(row?.title)?.rendered)
    if (slug === undefined || rendered === undefined) continue
    if (!KIRYUU_SLUG.test(slug) || seen.has(slug)) continue
    const title = decodeHtmlEntities(rendered.replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim()
    if (title === '') continue
    seen.add(slug)
    hits.push({ ref: slug, title })
  }
  return hits
}

export const parseKiryuuChapters = (
  html: string,
  slug: string
): KiryuuChapterEntry[] => {
  if (!KIRYUU_SLUG.test(slug)) return []
  const chapters: KiryuuChapterEntry[] = []
  const seen = new Set<string>()
  const re =
    /<a[^>]+href="(?:https?:\/\/v8\.kiryuu\.to)?\/manga\/([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9._-]*)\/?"/gi
  for (const match of html.matchAll(re)) {
    const foundSlug = match[1]?.trim()
    const chSlug = match[2]?.trim()
    if (foundSlug === undefined || chSlug === undefined) continue
    if (foundSlug.toLowerCase() !== slug.toLowerCase()) continue
    const cleanForNum = chSlug.replace(/\.\d{4,}$/, '').replace(/-/g, ' ')
    const number = parseChapterNumber(cleanForNum)
    if (number === undefined) continue
    const ref = `${slug}:${chSlug}`
    if (!KIRYUU_CHAPTER_REF.test(ref) || seen.has(ref)) continue
    seen.add(ref)
    chapters.push({ ref, number })
  }
  return chapters
}

export const parseKiryuuPages = (html: string): string[] => {
  const tsMatch = /ts_reader\.run\(\s*(\{[\s\S]*?\})\s*\)/i.exec(html)
  if (tsMatch?.[1] !== undefined) {
    try {
      const parsed = JSON.parse(tsMatch[1]) as {
        sources?: Array<{ images?: unknown[] }>
      }
      const images = parsed?.sources?.[0]?.images
      if (Array.isArray(images)) {
        const urls = images.filter(
          (u): u is string => typeof u === 'string' && u.startsWith('https://')
        )
        if (urls.length > 0) return urls
      }
    } catch {
      // fall through to img scan
    }
  }

  const urls: string[] = []
  const seen = new Set<string>()
  const re =
    /<img[^>]+(?:data-src|src)="(https:\/\/[^"]+\.(?:jpg|jpeg|png|webp)(?:\?[^"]*)?)"/gi
  for (const match of html.matchAll(re)) {
    const raw = match[1]?.trim()
    if (raw === undefined || SKIP_IMAGE_RE.test(raw) || seen.has(raw)) continue
    seen.add(raw)
    urls.push(raw)
  }
  return urls
}
