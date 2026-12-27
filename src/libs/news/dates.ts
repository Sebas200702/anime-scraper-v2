/**
 * Dates of a sentence, with precision and position. A year the sentence does
 * not fix is never guessed: the value stays `--04-16`.
 */
const MONTHS: Record<string, number> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
  enero: 1,
  febrero: 2,
  marzo: 3,
  abril: 4,
  mayo: 5,
  junio: 6,
  julio: 7,
  agosto: 8,
  septiembre: 9,
  octubre: 10,
  noviembre: 11,
  diciembre: 12,
}
const SEASONS: Record<string, [string, number]> = {
  winter: ['winter', 1],
  spring: ['spring', 4],
  summer: ['summer', 7],
  fall: ['fall', 10],
  invierno: ['winter', 1],
  primavera: ['spring', 4],
  verano: ['summer', 7],
  otoño: ['fall', 10],
}
const MONTH = Object.keys(MONTHS).join('|')
const SEASON = Object.keys(SEASONS).join('|')
const DATE = new RegExp(
  [
    `\\b(?<m1>${MONTH}) (?<d1>\\d{1,2})(?:st|nd|rd|th)?\\b(?:,? (?<y1>20\\d\\d))?`,
    `\\b(?<d2>\\d{1,2}) de (?<m2>${MONTH})(?: (?:de |del )?(?<y2>20\\d\\d))?`,
    `\\b(?<m3>${MONTH})(?: de| del)? (?<y3>20\\d\\d)`,
    `(?<![a-zñ])(?<s>${SEASON})(?: de| del)? (?<y4>20\\d\\d)`,
    `\\b(?:in|en|for) (?<y5>20\\d\\d)\\b`,
    // A bare month: after a time word or before "debut".
    `(?<=\\b(?:in|on|for|from|this|next|en) )(?<m4>${MONTH})\\b`,
    `\\b(?<m5>${MONTH})(?= (?:tv )?(?:debut|premiere))`,
  ].join('|'),
  'gi'
)

export const isRealDay = (year: number, month: number, day: number) => {
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

const pad = (n: number) => String(n).padStart(2, '0')

export interface Mention {
  date: string
  precision: 'day' | 'month' | 'season' | 'year'
  start: number
  end: number
  /** Last instant it covers; `null` without a year. */
  until: number | null
}

/** "next year" / "this April": the sentence fixes the year. */
const fixedYear = (sentence: string, publishedAt: Date | null) => {
  if (!publishedAt) return 0
  const year = publishedAt.getUTCFullYear()
  if (/\bnext year\b/i.test(sentence)) return year + 1
  return /\bthis year\b/i.test(sentence) ? year : 0
}

export const mentionsIn = (
  sentence: string,
  publishedAt: Date | null
): Mention[] => {
  const out: Mention[] = []
  for (const match of sentence.matchAll(DATE)) {
    const g = match.groups ?? {}
    const name = g.m1 ?? g.m2 ?? g.m3 ?? g.m4 ?? g.m5 ?? ''
    // Lower-case "may" and "march" are verbs.
    if ((g.m4 ?? g.m5) && !/^\p{Lu}/u.test(name) && /^(may|march)$/i.test(name))
      continue
    const month = MONTHS[name.toLowerCase()]
    const day = Number(g.d1 ?? g.d2)
    const written = Number(g.y1 ?? g.y2 ?? g.y3 ?? g.y4 ?? g.y5)
    const year = written || (month ? fixedYear(sentence, publishedAt) : 0)
    const prefix = year ? String(year) : '-'
    const at = { start: match.index, end: match.index + match[0].length }
    if (day) {
      if (!month || !isRealDay(year || 2024, month, day)) continue
      const until = year ? Date.UTC(year, month - 1, day) : null
      const date = `${prefix}-${pad(month)}-${pad(day)}`
      out.push({ ...at, date, precision: 'day', until })
    } else if (month) {
      const until = year ? Date.UTC(year, month, 0) : null
      const date = `${prefix}-${pad(month)}`
      out.push({ ...at, date, precision: 'month', until })
    } else if (g.s && year) {
      const [season, first] = SEASONS[g.s.toLowerCase()]!
      const until = Date.UTC(year, first + 2, 0)
      out.push({ ...at, date: `${year}-${season}`, precision: 'season', until })
    } else if (year) {
      const until = Date.UTC(year, 11, 31)
      out.push({ ...at, date: String(year), precision: 'year', until })
    }
  }
  return out
}
