/**
 * RSS 2.0, RSS 1.0 y Atom con el modo XML de cheerio (htmlparser2), que no
 * procesa DTD ni entidades externas.
 */
import * as cheerio from 'cheerio'
import type { FeedEntry, NewsFeed } from '../../types/news.js'
import { isRealDay } from './dates.js'
import { boundedXml } from './markup.js'
import { cleanText } from './text.js'
import { normalizeUrl, onHost } from './url.js'

const MAX_ENTRIES = 60
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')

/** Sin fecha: `null`. Fecha imposible o ilegible: inválida (se descarta). */
const date = (raw: string): Date | null => {
  const value = raw.trim()
  if (!value) return null
  const written =
    /\b(\d{1,2}) ([A-Z][a-z]{2}) (\d{4})\b/.exec(value) ??
    /^(\d{4})-(\d\d)-(\d\d)/.exec(value)
  if (written) {
    const iso = written[0].includes('-')
    const [, a, b, c] = written
    const year = Number(iso ? a : c)
    const month = iso ? Number(b) - 1 : MONTHS.indexOf(b!)
    const day = Number(iso ? c : a)
    if (!isRealDay(year, month + 1, day)) return new Date(Number.NaN)
  }
  return new Date(value)
}

export const parseFeed = (xml: string, feed: NewsFeed): FeedEntry[] => {
  const $ = cheerio.load(boundedXml(xml.trimStart()), { xml: true })
  if ($('rss, feed, rdf\\:RDF').length === 0)
    throw new Error(`news: ${feed.id} did not return a feed`)
  const entries = new Map<string, FeedEntry>()
  $('item, entry')
    .slice(0, MAX_ENTRIES)
    .each((_, node) => {
      const item = $(node)
      const text = (selector: string) => item.children(selector).first().text()
      const link =
        text('link').trim() ||
        item.children('link:not([rel]), link[rel=alternate]').attr('href') ||
        ''
      const url = normalizeUrl(link)
      // Los títulos pueden venir con entidades HTML dentro del XML.
      const title = cleanText(text('title')).slice(0, 500)
      if (!url || !title || !onHost(url, feed.url)) return
      const media = item
        .children('media\\:content, enclosure')
        .map((_, m) => $(m).attr('url') ?? '')
        .get()
        .map((src) => `<iframe src="${src.replace(/"/g, '')}"></iframe>`)
      entries.set(url, {
        url,
        title,
        publishedAt: date(
          text('pubDate') || text('dc\\:date') || text('published')
        ),
        html: [text('content\\:encoded') || text('description'), ...media].join(
          '\n'
        ),
      })
    })
  return [...entries.values()]
}
