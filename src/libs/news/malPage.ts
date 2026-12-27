/** Página de noticia de MAL: cuerpo y "Related Database Entries". */
import * as cheerio from 'cheerio'
import type { MalRef } from '../../types/news.js'
import { boundedHtml } from './markup.js'

export const parseMalArticle = (
  html: string
): { html: string; refs: MalRef[] } => {
  const $ = cheerio.load(boundedHtml(html, html.length))
  const refs = new Map<string, MalRef>()
  $('table.news-related-database a[href]').each((_, a) => {
    const match = /\/(anime|manga)\/(\d+)(?:\/|$)/.exec($(a).attr('href') ?? '')
    if (!match) return
    const ref = { type: match[1] as MalRef['type'], id: Number(match[2]) }
    refs.set(`${ref.type}:${ref.id}`, ref)
  })
  return {
    html: $('.news-container .content').first().html() ?? '',
    refs: [...refs.values()].slice(0, 20),
  }
}
