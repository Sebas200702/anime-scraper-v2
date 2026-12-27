/**
 * The labelled facts of a biography: one entry per `Label: value`, read only
 * from lines that start with a label. Every pattern runs on bounded text or
 * cannot backtrack across a run, so long lines stay linear.
 */
import type { AboutField } from '../../types/aboutFacts.js'

export interface Entry {
  field: AboutField
  /** Text after the colon, up to the next label. */
  value: string
  line: string
  hidden: boolean
  late: boolean
  qualified: boolean
  approximate: boolean
}

/** Spoiler delimiters `~!` `!~`, kept as one-character marks. */
const OPEN = '\u0001'
const CLOSE = '\u0002'
const PROSE_LENGTH = 150
const SEGMENT = 150

const LEAD = '^[\\s*_#>•·・\\u0001\\u0002‐–—-]*'
const NAMES =
  '(?:age|height|weight|birthday|birth ?date|date of birth|blood[ -]?(?:type|group))'

/** A line starts with a known label, or with a capitalised one. */
const KNOWN_START = new RegExp(
  `${LEAD}(?:[A-Za-z]{1,20} )?${NAMES}(?![A-Za-z])`,
  'i'
)
const TITLE_START = new RegExp(
  `${LEAD}[A-Z][A-Za-z0-9'’./-]*(?: (?:of|[A-Z&(][A-Za-z0-9'’./&)-]*)){0,4}[ \\t*_\\u0002]*:`
)

const LABEL = new RegExp(
  `(?<![A-Za-z])(${NAMES})(?![A-Za-z])(?:[ \\t*_]*\\(([^)\\n]{0,30})\\))?[ \\t*_\\u0001\\u0002]*:`,
  'gi'
)

const QUALIFIERS = new Set(
  'real actual apparent physical mental biological chronological original human true visual mecha robot unit overall total soul shoulder head full beast dragon form transformed released heel seated sitting max maximum estimated current starting initial new final demon monster vehicle flying combat'.split(
    ' '
  )
)

/** A following `Some Label:` (or a measurements block) ends the value. */
const NEXT_LABEL =
  /[,;]? (?:(?:[A-Z][A-Za-z'-]{0,20} ){0,3}[A-Z][A-Za-z'-]{0,20}(?: [a-z]{1,20})? ?:|(?:Bust|Three sizes)\b)/

const VALUE = /\d|\?|unknown|unkown|secret|^(?:AB|A|B|O)(?![A-Za-z])/i

/** One word alone before the label (`Breast Weight:`) names something else. */
const ONE_WORD = /^[\s*_#>•·・\u0001\u0002‐–—-]*[A-Za-z]{1,20}[ -]$/

const ENTITIES: Record<string, string> = {
  '&quot;': '"',
  '&#039;': "'",
  '&#39;': "'",
  '&#x27;': "'",
  '&amp;': '&',
  '&nbsp;': ' ',
}

const normalise = (about: string): string =>
  about
    .replace(/&(?:#?\w{1,6});/g, (entity) => ENTITIES[entity] ?? entity)
    .replace(/<br ?\/?>/gi, '\n')
    .replaceAll('~!', OPEN)
    .replaceAll('!~', CLOSE)

const fieldOf = (label: string): AboutField => {
  const name = label.toLowerCase()
  if (name.startsWith('blood')) return 'blood_type'
  if (name.includes('birth')) return 'birthday'
  return name as 'age' | 'height' | 'weight'
}

const EDGE = new Set([' ', '\t', '\r', '*', '_', '\u3000', OPEN, CLOSE])

const trimMarks = (text: string): string => {
  let start = 0
  let end = text.length
  while (start < end && EDGE.has(text.charAt(start))) start++
  while (end > start && EDGE.has(text.charAt(end - 1))) end--
  return text.slice(start, end)
}

/** The value alone: no markdown, no following fact, no closing period. */
const cleanValue = (segment: string): string => {
  let text = trimMarks(
    segment
      .replaceAll('__', '')
      .replaceAll('**', '')
      .replace(/\[\d{1,3}\]|[\u0001\u0002]/g, '')
  )
  // Two spaces separate facts, unless a conversion or a unit follows.
  const gap = /\s{2,}(?![\s(/]|(?:kg|cm)\b)/.exec(text)
  if (gap && gap.index > 0) text = text.slice(0, gap.index)
  const next = NEXT_LABEL.exec(text)
  // Cut only after a value: `Part II: 35` is one qualified value.
  if (next && next.index > 0 && VALUE.test(text.slice(0, next.index)))
    text = text.slice(0, next.index)
  text = trimMarks(text)
  while (/[.,;]$/.test(text)) text = trimMarks(text.slice(0, -1))
  return text
}

export const readEntries = (about: string): Entry[] => {
  const entries: Entry[] = []
  let depth = 0
  let late = false
  for (const line of normalise(about).split('\n')) {
    const labelled = KNOWN_START.test(line) || TITLE_START.test(line)
    if (!labelled && line.length >= PROSE_LENGTH) late = true
    const labels = labelled ? [...line.matchAll(LABEL)] : []
    let scanned = 0
    const advance = (to: number) => {
      for (; scanned < to; scanned++) {
        if (line[scanned] === OPEN) depth++
        else if (line[scanned] === CLOSE && depth > 0) depth--
      }
    }
    labels.forEach((match, i) => {
      advance(match.index)
      const from = match.index + match[0].length
      const to = Math.min(labels[i + 1]?.index ?? line.length, from + SEGMENT)
      const segment = line.slice(from, to)
      const before = line.slice(Math.max(0, match.index - 30), match.index)
      // `Height/Weight:` is one combined label, not a weight.
      if (before.endsWith('/')) return
      const word = /([A-Za-z]{1,20})[ \t*_-]*$/.exec(before)?.[1]
      const note = match[2]?.toLowerCase()
      entries.push({
        field: fieldOf(match[1] as string),
        value: cleanValue(segment),
        line: line
          .slice(0, 200)
          .replace(/[\u0001\u0002]/g, '')
          .trim(),
        hidden: depth > 0 || /^[\s*_]*\u0001/.test(segment),
        late,
        qualified:
          (word !== undefined && QUALIFIERS.has(word.toLowerCase())) ||
          ONE_WORD.test(before) ||
          (note !== undefined && !note.startsWith('est')),
        approximate: note?.startsWith('est') === true,
      })
    })
    advance(line.length)
  }
  return entries
}
