/**
 * RSS 2.0, RSS 1.0 y Atom con el modo XML de cheerio (htmlparser2), que no
 * procesa DTD ni entidades externas.
 */
import * as cheerio from 'cheerio'
import type { FeedEntry, NewsFeed } from '../../types/news.js'
import { cleanText } from './text.js'
import { normalizeUrl, onHost } from './url.js'

const MAX_ENTRIES = 60

const date = (raw: string): Date | null => {
  const value = new Date(raw.trim())
  return raw.trim() && !Number.isNaN(value.getTime()) ? value : null
}

export const parseFeed = (xml: string, feed: NewsFeed): FeedEntry[] => {
  const $ = cheerio.load(xml.trimStart(), { xml: true })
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
