/** HTML a texto plano en líneas; solo vive en memoria. */
import * as cheerio from 'cheerio'
import { boundedHtml } from './markup.js'

export const cleanText = (value: string): string =>
  cheerio
    .load(boundedHtml(value, 5000), null, false)
    .text()
    .replace(/\s+/g, ' ')
    .trim()

export const textLines = (html: string): string[] => {
  const broken = boundedHtml(html).replace(
    /<(br|\/p|\/li|\/h\d|\/div|\/tr)\b[^<>]*>/gi,
    '$&\n'
  )
  return cheerio
    .load(broken, null, false)
    .text()
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
}
