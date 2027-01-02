import { decodeHtmlEntities } from '../video-providers/spanish-slug-match.js'
import { asRecord, asString } from './http.js'

export const REWAYATCLUB_ORIGIN = 'https://rewayat.club'
export const REWAYATCLUB_SLUG = /^[a-z0-9][a-z0-9-]*$/i
export const REWAYATCLUB_CHAPTER_REF = /^([a-z0-9][a-z0-9-]*):(\d+(?:\.\d+)?)$/i

export interface RewayatClubSearchHit {
  readonly ref: string
  readonly title: string
  readonly altTitles?: readonly string[]
}

export interface RewayatClubChapterEntry {
  readonly ref: string
  readonly number: string
  readonly title?: string
}

const SCRIPT_OR_STYLE = /<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi
const ANY_TAG = /<[^>]+>/g

const cleanText = (value: string): string =>
  decodeHtmlEntities(value.replace(ANY_TAG, ''))
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

export const parseRewayatClubSearchHits = (
  body: unknown
): RewayatClubSearchHit[] => {
  const results = asRecord(body)?.results
  if (!Array.isArray(results)) return []
  const hits: RewayatClubSearchHit[] = []
  const seen = new Set<string>()
  for (const item of results) {
    const row = asRecord(item)
    const slug = asString(row?.slug)?.trim()
    if (slug === undefined || !REWAYATCLUB_SLUG.test(slug) || seen.has(slug)) {
      continue
    }
    const english = asString(row?.english)?.trim()
    const arabic = asString(row?.arabic)?.trim()
    const title = english || arabic
    if (!title) continue
    const altTitles: string[] = []
    if (arabic && arabic !== title) altTitles.push(arabic)
    seen.add(slug)
    hits.push({
      ref: slug,
      title,
      ...(altTitles.length > 0 ? { altTitles } : {}),
    })
  }
  return hits
}

export const parseRewayatClubChapters = (
  body: unknown,
  slug: string
): RewayatClubChapterEntry[] => {
  if (!REWAYATCLUB_SLUG.test(slug)) return []
  const results = asRecord(body)?.results
  if (!Array.isArray(results)) return []
  const chapters: RewayatClubChapterEntry[] = []
  const seen = new Set<string>()
  for (const item of results) {
    const row = asRecord(item)
    const numVal = row?.number
    if (typeof numVal !== 'number' && typeof numVal !== 'string') continue
    const num = Number(numVal)
    // Skip site announcement pseudo-chapters like 9999 / 999999.
    if (!Number.isFinite(num) || num < 0 || num >= 9000) continue
    const number = Number.isInteger(num) ? String(num) : String(num)
    const ref = `${slug}:${number}`
    if (!REWAYATCLUB_CHAPTER_REF.test(ref) || seen.has(ref)) continue
    seen.add(ref)
    const rawTitle = asString(row?.title)?.trim()
    chapters.push({
      ref,
      number,
      ...(rawTitle ? { title: rawTitle } : {}),
    })
  }
  return chapters
}

export const parseRewayatClubText = (body: unknown): string[] => {
  const raw = asRecord(body)?.content
  const flattenStrings = (value: unknown): string[] => {
    if (typeof value === 'string') return [value]
    if (Array.isArray(value)) return value.flatMap(flattenStrings)
    return []
  }
  const html = flattenStrings(raw).join('\n')
  if (html === '') return []

  const cleaned = html.replace(SCRIPT_OR_STYLE, '')
  return cleaned
    .split(/<p\b[^>]*>|<\/p>|<br\s*\/?>/i)
    .map((part) => cleanText(part))
    .filter((line) => line !== '' && line !== ',')
}
