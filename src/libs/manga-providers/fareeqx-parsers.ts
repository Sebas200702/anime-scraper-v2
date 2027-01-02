import { parseChapterNumber } from './chapter-number.js'

export const FAREEQX_ORIGIN = 'https://fareeqx.com'
export const FAREEQX_SLUG = /^[a-z0-9][a-z0-9._-]*$/i
export const FAREEQX_CHAPTER_REF =
  /^([a-z0-9][a-z0-9._-]*):(\d+(?:\.\d+)?)$/i

export interface FareeqXSearchHit {
  readonly ref: string
  readonly title: string
}

export interface FareeqXChapterEntry {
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

export const parseFareeqXSearchHits = (html: string): FareeqXSearchHit[] => {
  const hits: FareeqXSearchHit[] = []
  const seen = new Set<string>()
  const re =
    /<a[^>]+href="(?:https?:\/\/fareeqx\.com)?\/series\/([^"/?#]+)\/?"[^>]*>[\s\S]{0,600}?<h4[^>]*>([\s\S]*?)<\/h4>/gi
  for (const match of html.matchAll(re)) {
    const slug = match[1]?.trim()
    const rawTitle = match[2] ?? ''
    if (slug === undefined || !FAREEQX_SLUG.test(slug)) continue
    const key = slug.toLowerCase()
    if (seen.has(key)) continue
    const title = decodeHtmlEntities(rawTitle.replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim()
    if (title === '') continue
    seen.add(key)
    hits.push({ ref: slug, title })
  }
  return hits
}

export const parseFareeqXChapters = (
  html: string,
  slug: string
): FareeqXChapterEntry[] => {
  if (!FAREEQX_SLUG.test(slug)) return []
  const chapters: FareeqXChapterEntry[] = []
  const seen = new Set<string>()
  const re =
    /<a[^>]+href="(?:https?:\/\/fareeqx\.com)?\/series\/([^"/?#]+)\/(\d+(?:\.\d+)?)\/?"/gi
  for (const match of html.matchAll(re)) {
    const foundSlug = match[1]?.trim()
    const rawNum = match[2]?.trim()
    if (foundSlug === undefined || rawNum === undefined) continue
    if (foundSlug.toLowerCase() !== slug.toLowerCase()) continue
    const number = parseChapterNumber(rawNum)
    if (number === undefined) continue
    const ref = `${slug}:${number}`
    if (!FAREEQX_CHAPTER_REF.test(ref) || seen.has(ref)) continue
    seen.add(ref)
    chapters.push({ ref, number })
  }
  return chapters
}

export const parseFareeqXPages = (html: string): string[] => {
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
