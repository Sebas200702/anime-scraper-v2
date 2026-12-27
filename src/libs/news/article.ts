/**
 * The article's own body of a page: no menus, related posts or scripts. The
 * text is only read in memory to extract facts.
 */
import type { MalRef } from '../../types/news.js'
import { parseMalArticle } from './malPage.js'
import { boundedHtml, loadHtml } from './markup.js'

const BODY: Record<string, string> = {
  ann: '.meat',
  animeCorner: '.entry-content',
  anmoSugoi: '.entry-content',
}
const OTHER =
  'script,style,noscript,aside,nav,form,footer,.ruby-table-contents,[class*="related"],[class*="ruby-related"],[class*="author"],[class*="comment"]'

type Article = { html: string; refs: MalRef[] }

const bodyOf = (feed: string, page: string): Article => {
  if (feed === 'mal') return parseMalArticle(page)
  const selector = BODY[feed]
  if (!selector) return { html: '', refs: [] }
  const $ = loadHtml(boundedHtml(page, page.length))
  const body = $(selector).first()
  body.find(OTHER).remove()
  return { html: body.html() ?? '', refs: [] }
}

/** A page that cannot be read gives nothing; it never stops the others. */
export const parseArticle = (feed: string, page: string): Article => {
  try {
    return bodyOf(feed, page)
  } catch (error) {
    console.log(`news: ${feed} page not parsed (${(error as Error).name})`)
    return { html: '', refs: [] }
  }
}
