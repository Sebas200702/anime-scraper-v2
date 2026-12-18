import { decodeHtmlEntities } from '../video-providers/spanish-slug-match.js'
import { parseChapterNumber } from './chapter-number.js'

export const MANGAKATANA_ORIGIN = 'https://mangakatana.com'
export const SERIES_PATH = /^\/manga\/[a-z0-9-]+\.\d+$/
export const CHAPTER_PATH = /^\/manga\/[a-z0-9-]+\.\d+\/c[0-9a-z.-]+$/

const HIT =
  /<h3 class="title">\s*<a\b[^>]*\bhref="https:\/\/mangakatana\.com(\/manga\/[^"]+)"[^>]*>([^<]*)<\/a>/g
const CHAPTER =
  /<div class="chapter">\s*<a\b[^>]*\bhref="https:\/\/mangakatana\.com(\/manga\/[^"]+\/c[^"]+)"[^>]*>([^<]*)<\/a>/g
const IMAGE_ARRAY = /var thzq=\[([^\]]*)\]/
const LABEL_PREFIX = /^chapter\s*[\d.]+\s*[:\-–]?\s*/i

export const parseSearchHits = (html: string) =>
  [...html.matchAll(HIT)].flatMap(([, ref, title]) =>
    ref === undefined || title === undefined
      ? []
      : [{ ref, title: decodeHtmlEntities(title) }]
  )

/** Only links under `seriesRef`: the page sidebar lists other series' chapters. */
export const parseChapters = (html: string, seriesRef: string) => {
  const seen = new Set<string>()
  return [...html.matchAll(CHAPTER)].flatMap(([, path, rawLabel]) => {
    const label = decodeHtmlEntities(rawLabel ?? '').trim()
    const number = parseChapterNumber(label)
    if (path === undefined || number === undefined || seen.has(path)) return []
    if (!path.startsWith(`${seriesRef}/c`)) return []
    seen.add(path)
    const title = label.replace(LABEL_PREFIX, '').trim()
    return [{ path, number, ...(title && title !== label ? { title } : {}) }]
  })
}

export const parseImages = (html: string): string[] =>
  [
    ...(IMAGE_ARRAY.exec(html)?.[1] ?? '').matchAll(/'(https:\/\/[^']+)'/g),
  ].flatMap(([, url]) => (url === undefined ? [] : [url]))
