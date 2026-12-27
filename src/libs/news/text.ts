/** HTML a texto plano en líneas; solo vive en memoria. */
import { boundedHtml, loadHtml } from './markup.js'

export const cleanText = (value: string): string =>
  loadHtml(boundedHtml(value, 5000)).root().text().replace(/\s+/g, ' ').trim()

export const textLines = (html: string): string[] => {
  const broken = boundedHtml(html).replace(
    /<(br|\/?(?:p|li|h\d|div|tr|td|dt|dd|ul|ol|figure|figcaption|blockquote))\b[^<>]*>/gi,
    '$&\n'
  )
  return loadHtml(broken)
    .root()
    .text()
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
}
