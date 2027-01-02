import { decodeHtmlEntities } from '../video-providers/spanish-slug-match.js'

export const QUANBEN_ORIGIN = 'https://www.quanben.io'
export const QUANBEN_SLUG = /^[a-z0-9][a-z0-9-]*$/i
export const QUANBEN_CHAPTER_REF = /^([a-z0-9][a-z0-9-]*):(\d+)$/i

export interface QuanbenSearchHit {
  readonly ref: string
  readonly title: string
}

export interface QuanbenChapterEntry {
  readonly ref: string
  readonly number: string
  readonly title?: string
}

const SCRIPT_OR_STYLE = /<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi
const PARAGRAPH_TAG = /<p\b[^>]*>([\s\S]*?)<\/p>/gi
const ANY_TAG = /<[^>]+>/g

const cleanText = (value: string): string =>
  decodeHtmlEntities(value.replace(ANY_TAG, ''))
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

export const parseQuanbenSearchHits = (html: string): QuanbenSearchHit[] => {
  const hits: QuanbenSearchHit[] = []
  const seen = new Set<string>()
  const re =
    /<a[^>]+href="\/n\/([a-z0-9][a-z0-9-]*)\/"[^>]*>([\s\S]{1,200}?)<\/a>/gi
  for (const match of html.matchAll(re)) {
    const slug = match[1]?.trim()
    if (slug === undefined || !QUANBEN_SLUG.test(slug) || seen.has(slug)) {
      continue
    }
    const title = cleanText(match[2] ?? '')
    if (title === '') continue
    seen.add(slug)
    hits.push({ ref: slug, title })
  }
  return hits
}

export const parseQuanbenChapters = (
  html: string,
  slug: string
): QuanbenChapterEntry[] => {
  if (!QUANBEN_SLUG.test(slug)) return []
  const chapters: QuanbenChapterEntry[] = []
  const seen = new Set<string>()
  const re = new RegExp(
    `<a[^>]+href="\\/n\\/${slug}\\/(\\d+)\\.html"[^>]*>([\\s\\S]{1,200}?)<\\/a>`,
    'gi'
  )
  for (const match of html.matchAll(re)) {
    const id = match[1]
    if (id === undefined) continue
    const ref = `${slug}:${id}`
    if (!QUANBEN_CHAPTER_REF.test(ref) || seen.has(ref)) continue
    seen.add(ref)
    const rawTitle = cleanText(match[2] ?? '')
    chapters.push({
      ref,
      number: id,
      ...(rawTitle !== '' ? { title: rawTitle } : {}),
    })
  }
  return chapters
}

export const parseQuanbenText = (html: string): string[] => {
  const start = html.indexOf('id="content"')
  if (start === -1) return []
  const slice = html.slice(start)
  const end = slice.indexOf('</div>')
  const body = (end === -1 ? slice : slice.slice(0, end)).replace(
    SCRIPT_OR_STYLE,
    ''
  )
  return [...body.matchAll(PARAGRAPH_TAG)]
    .map(([, inner]) => cleanText(inner ?? ''))
    .filter((line) => line !== '')
}
