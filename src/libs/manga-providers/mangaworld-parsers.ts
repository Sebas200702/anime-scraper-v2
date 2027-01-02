import { decodeHtmlEntities } from '../video-providers/spanish-slug-match.js'
import { parseChapterNumber } from './chapter-number.js'

export const MANGAWORLD_ORIGIN = 'https://www.mangaworld.me'
export const SERIES_PATH = /^\/manga\/\d+\/[a-z0-9-]+$/i
export const CHAPTER_PATH = /^\/manga\/\d+\/[a-z0-9-]+\/read\/[0-9a-f]{24}$/i

const SEARCH_HIT =
  /<a\b[^>]*\bhref="https?:\/\/www\.mangaworld\.(?:me|ac)(\/manga\/\d+\/[a-z0-9-]+)"[^>]*\btitle="([^"]+)"/gi
const CHAPTER_ANCHOR =
  /<a\b[^>]*\bhref="https?:\/\/www\.mangaworld\.(?:me|ac)(\/manga\/\d+\/[a-z0-9-]+\/read\/[0-9a-f]{24})"[^>]*>([\s\S]*?)<\/a>/gi
const CH_NAME = /<span class="ch-name">([^<]+)<\/span>/i
const READER_IMAGE = /<img\b[^>]*\bclass="reader-page"[^>]*>/gi
const IMAGE_SRC = /\bsrc="(https?:\/\/[^"]+)"/i

export const parseMangaWorldSearchHits = (html: string) => {
  const seen = new Set<string>()
  return [...html.matchAll(SEARCH_HIT)].flatMap(([, path, rawTitle]) => {
    if (path === undefined || rawTitle === undefined || seen.has(path)) return []
    if (!SERIES_PATH.test(path)) return []
    seen.add(path)
    return [{ ref: path, title: decodeHtmlEntities(rawTitle).trim() }]
  })
}

export const parseMangaWorldChapters = (html: string, seriesRef: string) => {
  const seen = new Set<string>()
  const prefix = `${seriesRef.toLowerCase()}/read/`
  return [...html.matchAll(CHAPTER_ANCHOR)].flatMap(([, path, inner]) => {
    if (path === undefined || inner === undefined || seen.has(path)) return []
    if (!path.toLowerCase().startsWith(prefix) || !CHAPTER_PATH.test(path)) {
      return []
    }
    const nameMatch = CH_NAME.exec(inner)?.[1]
    if (nameMatch === undefined) return []
    const label = decodeHtmlEntities(nameMatch).trim()
    const number = parseChapterNumber(label)
    if (number === undefined) return []
    seen.add(path)
    return [{ ref: path, number }]
  })
}

export const parseMangaWorldImages = (html: string): string[] => {
  const urls = [...html.matchAll(READER_IMAGE)].flatMap(([tag]) => {
    const src = IMAGE_SRC.exec(tag)?.[1]
    return src === undefined ? [] : [decodeHtmlEntities(src)]
  })
  return [...new Set(urls)]
}
