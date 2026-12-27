/**
 * Hechos de un item: valores cortos, nunca frases ni texto de la fuente.
 */
import * as cheerio from 'cheerio'
import type { NewsFacts } from '../../types/news.js'
import { credits } from './credits.js'
import { extractDates } from './dates.js'
import { boundedHtml } from './markup.js'
import { textLines } from './text.js'
import { normalizeUrl } from './url.js'

/** Deja margen bajo el `CHECK` de 8192 bytes de `news_signal.facts`. */
const MAX_FACTS_BYTES = 7500

const YOUTUBE =
  /(?:youtube(?:-nocookie)?\.com\/(?:embed\/|watch\?v=)|youtu\.be\/)([\w-]{11})(?![\w-])/
const SOCIAL =
  /(^|\.)(x\.com|twitter\.com|facebook\.com|instagram\.com|youtube\.com|youtu\.be|tiktok\.com)$/

const officialSite = (html: string): string | undefined => {
  const $ = cheerio.load(html, null, false)
  for (const a of $('a[href]').toArray()) {
    const link = $(a)
    const before = (a.prev as { data?: string } | null)?.data ?? ''
    const labelled =
      /official (web ?)?site|sitio (web )?oficial|web oficial/i.test(
        link.text()
      ) || /(official (web ?)?site|sitio oficial):\s*$/i.test(before)
    const url = labelled ? normalizeUrl(link.attr('href') ?? '') : null
    if (url && url.length <= 200 && !SOCIAL.test(new URL(url).hostname))
      return url
  }
  return undefined
}

const quoted = (title: string): string[] =>
  [...title.matchAll(/(?:^|\s)['‘"“](.{2,120}?)['’"”](?=\s|$|[,.:;!?])/g)].map(
    (m) => m[1]!
  )

/** Recorta listas hasta que el JSON cabe en la columna. */
export const capFacts = (facts: NewsFacts): NewsFacts => {
  const out = structuredClone(facts)
  const size = () => Buffer.byteLength(JSON.stringify(out, null, 1))
  while (size() > MAX_FACTS_BYTES) {
    const longest = Object.values(out)
      .filter(Array.isArray)
      .sort((a, b) => b.length - a.length)[0]
    if (!longest?.length) return {}
    longest.pop()
  }
  return out
}

export const extractFacts = (input: {
  title: string
  html: string
  publishedAt: Date | null
  language: string
}): NewsFacts => {
  const html = boundedHtml(input.html)
  const lines = textLines(html)
  const facts: NewsFacts = { language: input.language }
  const titles = quoted(input.title)
  if (titles.length) facts.titles = titles
  const dates = extractDates(
    [input.title, ...lines].join('\n'),
    input.publishedAt
  )
  if (dates.length) {
    facts.dates = dates.map((d) => d.date)
    facts.datePrecisions = dates.map((d) => d.precision)
  }
  const { cast, staff } = credits(lines)
  if (cast.length) facts.cast = cast
  if (staff.length) facts.staff = staff
  const trailer = YOUTUBE.exec(html)?.[1]
  if (trailer) facts.trailerUrl = `https://www.youtube.com/watch?v=${trailer}`
  const site = officialSite(html)
  if (site) facts.officialSite = site
  return capFacts(facts)
}
