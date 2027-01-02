import { decodeHtmlEntities } from '../video-providers/spanish-slug-match.js'
import { parseChapterNumber } from './chapter-number.js'

export const BAKAINUA_ORIGIN = 'https://baka.in.ua'
export const BAKAINUA_SLUG = /^[a-z0-9][a-z0-9-]*$/i

export interface BakaInUaSearchHit {
  readonly ref: string
  readonly title: string
}

export interface BakaInUaChapterEntry {
  readonly ref: string
  readonly number: string
  readonly title?: string
}

const SCRIPT_OR_STYLE = /<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi
const PARAGRAPH_TAG = /<p\b[^>]*>([\s\S]*?)<\/p>/gi
const ANY_TAG = /<[^>]+>/g

const SKIP_FICTION_SLUGS = new Set([
  'calendar',
  'alphabetical',
  'genres',
  'search',
  'new',
  'popular',
])

const cleanText = (value: string): string =>
  decodeHtmlEntities(value.replace(ANY_TAG, ''))
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

export const parseBakaInUaSearchHits = (html: string): BakaInUaSearchHit[] => {
  const hits: BakaInUaSearchHit[] = []
  const seen = new Set<string>()
  const re =
    /<a[^>]+href="\/fictions\/([a-z0-9][a-z0-9-]*)"[^>]*>([\s\S]{1,300}?)<\/a>/gi
  for (const match of html.matchAll(re)) {
    const slug = match[1]?.trim()
    if (
      slug === undefined ||
      !BAKAINUA_SLUG.test(slug) ||
      SKIP_FICTION_SLUGS.has(slug.toLowerCase()) ||
      seen.has(slug)
    ) {
      continue
    }
    const title = cleanText(match[2] ?? '')
    if (title === '' || title.length < 2) continue
    seen.add(slug)
    hits.push({ ref: slug, title })
  }
  return hits
}

export const parseBakaInUaChapters = (html: string): BakaInUaChapterEntry[] => {
  const chapters: BakaInUaChapterEntry[] = []
  const seen = new Set<string>()
  const re =
    /<a[^>]+href="(\/chapters\/[a-z0-9][a-z0-9._-]*)"[^>]*>([\s\S]{1,300}?)<\/a>/gi
  for (const match of html.matchAll(re)) {
    const path = match[1]?.trim()
    if (path === undefined || seen.has(path)) continue
    const title = cleanText(match[2] ?? '')
    const slugNumMatch = /-rozdil-(\d+(?:-\d+)?)(?:-|$)/i.exec(path)
    const numSource =
      slugNumMatch?.[1] !== undefined
        ? slugNumMatch[1].replace('-', '.')
        : title
    const number = parseChapterNumber(numSource)
    if (number === undefined) continue
    seen.add(path)
    chapters.push({
      ref: path,
      number,
      ...(title !== '' ? { title } : {}),
    })
  }
  return chapters
}

export const parseBakaInUaText = (html: string): string[] => {
  const proseIdx = html.search(/class="[^"]*\bprose\b[^"]*dark:prose-invert/i)
  if (proseIdx === -1) return []
  const openEnd = html.indexOf('>', proseIdx)
  if (openEnd === -1) return []
  const slice = html.slice(openEnd + 1)
  const endIdx = slice.search(/<\/article>|<\/main>|<div[^>]+reader-bottom/i)
  const body = (endIdx === -1 ? slice : slice.slice(0, endIdx)).replace(
    SCRIPT_OR_STYLE,
    ''
  )
  return [...body.matchAll(PARAGRAPH_TAG)]
    .map(([, inner]) => cleanText(inner ?? ''))
    .filter((line) => line !== '')
}
