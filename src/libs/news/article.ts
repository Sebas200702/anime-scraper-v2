/**
 * The article's own body of a page: no menus, related posts or scripts. The
 * text is only read in memory to extract facts.
 */
import * as cheerio from 'cheerio'
import type { MalRef } from '../../types/news.js'
import { parseMalArticle } from './malPage.js'
import { boundedHtml } from './markup.js'

const BODY: Record<string, string> = {
  ann: '.meat',
  animeCorner: '.entry-content',
  anmoSugoi: '.entry-content',
}
const OTHER =
  'script,style,noscript,aside,nav,form,footer,.ruby-table-contents,[class*="related"],[class*="ruby-related"],[class*="author"],[class*="comment"]'

export const parseArticle = (
  feed: string,
  page: string
): { html: string; refs: MalRef[] } => {
  if (feed === 'mal') return parseMalArticle(page)
  const selector = BODY[feed]
  if (!selector) return { html: '', refs: [] }
  const $ = cheerio.load(boundedHtml(page, page.length))
  const body = $(selector).first()
  body.find(OTHER).remove()
  return { html: body.html() ?? '', refs: [] }
}
