import { decodeHtmlEntities } from '../video-providers/spanish-slug-match.js'
import { asRecord, asString } from './http.js'

export const RANOBELIB_API = 'https://api.cdnlibs.org/api'
export const RANOBELIB_SITE = 'https://ranobelib.me/'

const SCRIPT_OR_STYLE = /<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi
const PARAGRAPH_TAG = /<p\b[^>]*>([\s\S]*?)<\/p>/gi
const ANY_TAG = /<[^>]+>/g

/**
 * Extracts clean plain-text paragraphs from a RanobeLib chapter response.
 * Supports both HTML string `data.content` (`<p>...</p>`) and ProseMirror/TipTap
 * JSON node arrays just in case an entry uses structured content.
 */
export const parseRanobeLibText = (body: unknown): string[] => {
  const content = asRecord(asRecord(body)?.data)?.content
  if (typeof content === 'string') {
    const cleaned = content.replace(SCRIPT_OR_STYLE, '')
    const paragraphs = [...cleaned.matchAll(PARAGRAPH_TAG)]
      .map(([, inner]) =>
        decodeHtmlEntities((inner ?? '').replace(ANY_TAG, ''))
          .replace(/\s+/g, ' ')
          .trim()
      )
      .filter((text) => text !== '')
    if (paragraphs.length > 0) return paragraphs
    const fallback = decodeHtmlEntities(cleaned.replace(ANY_TAG, ''))
      .split(/\r?\n+/)
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter((line) => line !== '')
    return fallback
  }

  const nodes = asRecord(content)?.content
  if (Array.isArray(nodes)) {
    const collectText = (node: unknown): string => {
      const rec = asRecord(node)
      if (rec === null) return ''
      const text = asString(rec.text)
      if (text !== undefined) return text
      const children = Array.isArray(rec.content) ? rec.content : []
      return children.map(collectText).join('')
    }
    return nodes
      .map((node) => collectText(node).replace(/\s+/g, ' ').trim())
      .filter((text) => text !== '')
  }

  return []
}
