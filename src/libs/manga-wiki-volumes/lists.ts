import { parameters, plain, templates } from './wikitext.js'

/** One volume of a `Graphic novel list`, with its whole chapters. */
export interface ListedVolume {
  readonly volume: number
  readonly chapters: readonly number[]
}

const VOLUME = /\{\{\s*Graphic novel list\s*(?=[|\n])/gi
const NUMBERED = /\{\{\s*(?:numbered|ordered) list\b/gi
const COLUMNS = ['', 'Col1', 'Col2', 'Col3', 'Col4', 'Col5', 'Col6']
/** Longer ranges (`2001–2100`) are not chapters of one volume. */
const MAX_RANGE = 200

/** `* 12. "Title"`, `* Chapter 12: ...`, `* #12 ...`, `* Chapters 12–20`. */
const ITEM =
  /^\s*(?:[*:#]+\s*['"“]*|(?=Chapters?\s))(?:\p{L}[\p{L}'’-]*\s*[.:#]?\s*)?#?\s*(\d{1,4}(?:\.\d+)?)(?:\s*[–-]\s*(\d{1,4}))?(?=[\s.:,)"“{'–-]|$)/u

const fromTemplate = (template: string): number[] => {
  const named = parameters(template)
  let next = Number.parseInt(named.get('start') ?? '1', 10)
  const numbers: number[] = []
  for (const [key, text] of named) {
    if (!/^\d+$/.test(key) || !text) continue
    const own = named.get(`item${key}_value`) ?? named.get(`${key}_value`)
    if (own) next = Number.parseInt(own, 10)
    numbers.push(next++)
  }
  return numbers
}

const fromHtml = (text: string): number[] => {
  const numbers: number[] = []
  for (const list of text.matchAll(/<ol([^>]*)>([\s\S]*?)(?:<\/ol>|$)/gi)) {
    let next = Number(list[1]?.match(/start\s*=\s*["']?(\d+)/)?.[1] ?? 1)
    for (const item of (list[2] ?? '').matchAll(/<li([^>]*)>/gi)) {
      next = Number(item[1]?.match(/value\s*=\s*["']?(\d+)/)?.[1] ?? next)
      numbers.push(next++)
    }
  }
  return numbers
}

/** `#<li value="8">"A"` and the `#` lines after it. */
const fromHashes = (text: string): number[] => {
  const numbers: number[] = []
  let next: number | undefined
  for (const line of text.split('\n')) {
    if (!/^\s*#[^#*:]/.test(line)) continue
    const value = line.match(/^\s*#\s*<li\s+value\s*=\s*["']?(\d+)/i)?.[1]
    if (value) next = Number(value)
    if (next !== undefined) numbers.push(next++)
  }
  return numbers
}

const fromLines = (text: string): number[] =>
  text.split('\n').flatMap((line) => {
    const match = line.match(ITEM)
    if (!match) return []
    const first = Number(match[1])
    const last = match[2] ? Number(match[2]) : first
    if (last < first || last - first > MAX_RANGE) return [first]
    return Array.from({ length: last - first + 1 }, (_, i) => first + i)
  })

/** The module behind `Numbered list`, called directly on very long pages. */
const INVOKED = /\{\{\s*#invoke:\s*list\s*\|\s*ordered\b/gi

const chaptersOf = (source: string): number[] => {
  const text = source.replace(INVOKED, '{{numbered list')
  const marked = [
    ...templates(text, NUMBERED).flatMap(fromTemplate),
    ...fromHtml(text),
    ...fromHashes(text),
  ]
  const numbers = marked.length > 0 ? marked : fromLines(text)
  return numbers.filter((n) => Number.isInteger(n))
}

/** Volumes of a page, in page order. */
export const parseVolumes = (page: string): ListedVolume[] =>
  templates(plain(page), VOLUME).flatMap((template) => {
    const named = parameters(template)
    const volume = Number(named.get('VolumeNumber') || Number.NaN)
    if (!Number.isInteger(volume) || volume < 1) return []
    const text = COLUMNS.map((c) => named.get(`ChapterList${c}`) ?? '')
    return [{ volume, chapters: chaptersOf(text.join('\n')) }]
  })

/** One page may list a series and its spin-offs: each restarts its volumes. */
export const splitSeries = (
  volumes: readonly ListedVolume[]
): ListedVolume[][] => {
  const series: ListedVolume[][] = []
  for (const listed of volumes) {
    const current = series.at(-1)
    const last = current?.at(-1)
    if (current && last && listed.volume > last.volume) current.push(listed)
    else series.push([listed])
  }
  return series
}
