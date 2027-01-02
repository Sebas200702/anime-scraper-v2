import { decodeHtmlEntities } from '../video-providers/spanish-slug-match.js'
import { parseChapterNumber } from './chapter-number.js'
import { asRecord, asString } from './http.js'

export const SCANVF_ORIGIN = 'https://www.scan-vf.net'
export const SERIES_SLUG = /^[a-z0-9][a-z0-9_-]*$/i
export const CHAPTER_REF = /^([a-z0-9][a-z0-9_-]*)\/(chapitre-[a-z0-9.-]+)$/i

const CHAPTER_LINK =
  /<a\b[^>]*\bhref="https?:\/\/www\.scan-vf\.net\/([a-z0-9_-]+\/chapitre-([0-9]+(?:\.[0-9]+)?))"[^>]*>([^<]*)<\/a>/gi
const PAGE_IMAGE = /data-src=['"]\s*(https?:\/\/[^'"\s]+)\s*['"]/gi

export const parseScanVfSearchHits = (body: unknown) => {
  const suggestions = asRecord(body)?.suggestions
  if (!Array.isArray(suggestions)) return []
  return suggestions.flatMap((entry) => {
    const row = asRecord(entry)
    const slug = asString(row?.data)
    const title = asString(row?.value)
    if (slug === undefined || title === undefined || !SERIES_SLUG.test(slug)) {
      return []
    }
    return [{ ref: slug, title: decodeHtmlEntities(title).trim() }]
  })
}

export const parseScanVfChapters = (html: string, seriesSlug: string) => {
  const seen = new Set<string>()
  const prefix = `${seriesSlug.toLowerCase()}/`
  return [...html.matchAll(CHAPTER_LINK)].flatMap(([, ref, rawNum]) => {
    if (ref === undefined || rawNum === undefined) return []
    if (!ref.toLowerCase().startsWith(prefix)) return []
    const number = parseChapterNumber(rawNum)
    if (number === undefined || seen.has(ref)) return []
    seen.add(ref)
    return [{ ref, number }]
  })
}

export const parseScanVfImages = (html: string): string[] => {
  const urls = [...html.matchAll(PAGE_IMAGE)].flatMap(([, url]) =>
    url === undefined ? [] : [decodeHtmlEntities(url)]
  )
  return [...new Set(urls)]
}
