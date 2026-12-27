/**
 * Acota el marcado ajeno antes de parsearlo, en tiempo lineal: tamaño máximo y
 * profundidad máxima (las etiquetas de más se quitan, el texto queda).
 */
import * as cheerio from 'cheerio'
import { safeMarkup } from './safeMarkup.js'

export const MAX_ITEM_CHARS = 100_000
const MAX_DEPTH = 200

const VOID =
  /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/i
// El nombre acaba en un separador y `[^<>]*` corta en el siguiente `<`: sin
// retroceso cuadrático.
const TAG = /<(\/?)([a-zA-Z][\w:-]*)(?=[\s/<>])[^<>]*>/g

const limitDepth = (markup: string, xml = false): string => {
  let depth = 0
  return markup.replace(TAG, (tag, close: string, name: string) => {
    // En XML no hay etiquetas vacías por nombre (`<link>` se cierra).
    if ((!xml && VOID.test(name)) || tag.endsWith('/>')) return tag
    if (close) {
      const over = depth > MAX_DEPTH
      depth = Math.max(0, depth - 1)
      return over ? ' ' : tag
    }
    return ++depth > MAX_DEPTH ? ' ' : tag
  })
}

export const boundedHtml = (html: string, max = MAX_ITEM_CHARS): string =>
  safeMarkup(html.slice(0, max))

/** Sin reconstrucción de formatos: lineal sobre el marcado ya saneado. */
export const loadHtml = (html: string) =>
  cheerio.load(html, { xml: { xmlMode: false } }, false)

/** Igual para un documento XML: el contenido CDATA es texto y no se toca. */
export const boundedXml = (xml: string): string => {
  const parts: string[] = []
  let at = 0
  while (at < xml.length) {
    const start = xml.indexOf('<![CDATA[', at)
    const end = start < 0 ? -1 : xml.indexOf(']]>', start)
    if (end < 0) break
    parts.push(xml.slice(at, start), '\u0000', xml.slice(start, end + 3))
    at = end + 3
  }
  parts.push(xml.slice(at))
  // La profundidad se cuenta una vez, sobre todo lo que está fuera de CDATA.
  const cdata: string[] = []
  const outside = parts
    .filter((p, i) => {
      if (parts[i - 1] !== '\u0000') return true
      cdata.push(p)
      return false
    })
    .join('')
  let next = 0
  return limitDepth(outside, true).replaceAll(
    '\u0000',
    () => cdata[next++] ?? ''
  )
}
