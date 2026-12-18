import { decodeHtmlEntities } from '../video-providers/spanish-slug-match.js'
import { parseChapterNumber } from './chapter-number.js'

export const MANGAPILL_ORIGIN = 'https://mangapill.com'
export const SERIES_PATH = /^\/manga\/\d+\/[a-z0-9-]+$/
export const CHAPTER_PATH = /^\/chapters\/[0-9-]+\/[a-z0-9.-]+$/

const HIT =
  /<a\b(?=[^>]*\bclass="mb-2")[^>]*\bhref="(\/manga\/\d+\/[^"]+)"[^>]*>\s*<div[^>]*>([^<]*)<\/div>/g
const CHAPTER = /<a\b[^>]*\bhref="(\/chapters\/[^"]+)"[^>]*>/g
const SLUG_NUMBER = /-chapter-(\d+(?:\.\d+)?)$/
const IMAGE = /<img class="js-page" data-src="(https:\/\/[^"]+)"/g

export const parseSearchHits = (html: string) =>
  [...html.matchAll(HIT)].flatMap(([, ref, title]) =>
    ref === undefined || title === undefined
      ? []
      : [{ ref, title: decodeHtmlEntities(title).trim() }]
  )

/** The visible label carries group noise ("Group 2 Chapter 386"): number comes from the slug. */
export const parseChapters = (html: string) => {
  const seen = new Set<string>()
  return [...html.matchAll(CHAPTER)].flatMap(([, path]) => {
    if (path === undefined || seen.has(path)) return []
    const raw = SLUG_NUMBER.exec(path)?.[1]
    const number = raw === undefined ? undefined : parseChapterNumber(raw)
    if (number === undefined) return []
    seen.add(path)
    return [{ path, number }]
  })
}

export const parseImages = (html: string): string[] =>
  [...html.matchAll(IMAGE)].flatMap(([, url]) =>
    url === undefined ? [] : [url]
  )
