import { decodeHtmlEntities } from '../video-providers/spanish-slug-match.js'
import { parseChapterNumber } from './chapter-number.js'

export const KOMIKU_API = 'https://api.komiku.org'
export const KOMIKU_ORIGIN = 'https://komiku.org'
export const SERIES_PATH = /^\/manga\/[a-z0-9-]+\/?$/i
export const CHAPTER_PATH = /^\/[a-z0-9-]+chapter-[a-z0-9.-]+\/?$/i

const SEARCH_CARD = '<div class="bge">'
const HIT_LINK = /<a\b[^>]*\bhref="(\/manga\/[^"]+)"[^>]*>\s*<h3>([^<]+)<\/h3>/i
const CHAPTER_ANCHOR =
  /<a\b[^>]*\bhref="(\/[^"]*chapter-[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi
const CHAPTER_IMG_TAG = /<img\b[^>]*\balt="[^"]*\bgambar\s+\d+"[^>]*>/gi
const IMAGE_SRC = /\bsrc="(https?:\/\/[^"]+)"/i

export const parseKomikuSearchHits = (html: string) =>
  html
    .split(SEARCH_CARD)
    .slice(1)
    .flatMap((chunk) => {
      const match = HIT_LINK.exec(chunk)
      if (match?.[1] === undefined || match[2] === undefined) return []
      const ref = match[1].endsWith('/') ? match[1] : `${match[1]}/`
      if (!SERIES_PATH.test(ref)) return []
      return [{ ref, title: decodeHtmlEntities(match[2]).trim() }]
    })

export const parseKomikuChapters = (html: string) => {
  const seen = new Set<string>()
  const entries: { ref: string; number: string }[] = []
  for (const [, rawPath, rawInner] of html.matchAll(CHAPTER_ANCHOR)) {
    if (rawPath === undefined || rawInner === undefined) continue
    const label = decodeHtmlEntities(rawInner.replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim()
    // Skip "Mulai Baca ..." shortcut links; real rows start with "Chapter ...".
    if (!/^chapter\b/i.test(label)) continue
    const number = parseChapterNumber(label)
    if (number === undefined || !CHAPTER_PATH.test(rawPath) || seen.has(rawPath)) {
      continue
    }
    seen.add(rawPath)
    entries.push({ ref: rawPath, number })
  }
  return entries
}

export const parseKomikuImages = (html: string): string[] => {
  const urls = [...html.matchAll(CHAPTER_IMG_TAG)].flatMap(([tag]) => {
    const src = IMAGE_SRC.exec(tag)?.[1]
    return src === undefined ? [] : [decodeHtmlEntities(src)]
  })
  return [...new Set(urls)]
}
