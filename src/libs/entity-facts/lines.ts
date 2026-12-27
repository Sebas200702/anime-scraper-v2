/** `Label: value` lines of a biography, with spoiler and prose marks. */

export interface Line {
  label: string
  value: string
  hidden: boolean
  /** After the first paragraph of prose. */
  late: boolean
}

const LABELLED =
  /^[\s>*_•·・‐–—-]*([A-Za-z][A-Za-z0-9' /&()]{0,32}?)[\s*_]*[:：](.*)$/
const PROSE_LENGTH = 150
const VALUE_LENGTH = 200

export const readLines = (about: string): Line[] => {
  const out: Line[] = []
  let depth = 0
  let late = false
  const text = about.replace(/<br ?\/?>/gi, '\n').replaceAll('&amp;', '&')
  for (const line of text.split('\n')) {
    const opens = line.split('~!').length - 1
    const closes = line.split('!~').length - 1
    const hidden = depth > 0 || opens > 0
    depth = Math.max(0, depth + opens - closes)
    const match = line.length < 400 ? LABELLED.exec(line) : null
    if (!match) {
      if (line.length >= PROSE_LENGTH) late = true
      continue
    }
    const value = (match[2] as string).replace(/\*\*|__|^[\s*_]+/g, '').trim()
    if (!value || value.length > VALUE_LENGTH) continue
    const label = (match[1] as string).toLowerCase().replace(/\s+/g, ' ').trim()
    out.push({ label, value, hidden, late })
  }
  return out
}

/** Splits a list on commas and semicolons that are outside parentheses. */
export const splitList = (value: string): string[] => {
  const parts: string[] = []
  let depth = 0
  let part = ''
  for (const char of value) {
    if (char === '(' || char === '（') depth++
    if (char === ')' || char === '）') depth--
    if (depth <= 0 && (char === ',' || char === ';' || char === '、')) {
      parts.push(part)
      part = ''
    } else part += char
  }
  parts.push(part)
  return parts.map((p) => p.replace(/^\s*and\s+/i, '').trim()).filter(Boolean)
}
