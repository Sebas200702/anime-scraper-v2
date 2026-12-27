/** Fechas con su precisión, leídas del titular y el texto de un item. */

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
    `\\b(?:in|en) (?<y5>20\\d\\d)\\b`,
  ].join('|'),
  'gi'
)

export const isRealDay = (year: number, month: number, day: number) => {
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

const pad = (n: number) => String(n).padStart(2, '0')
const WEEK = 7 * 86_400_000

/** Fechas con su precisión; las de antes de la noticia son contexto y sobran. */
export const extractDates = (
  text: string,
  publishedAt: Date | null
): { date: string; precision: string }[] => {
  const since = publishedAt?.getTime() ? publishedAt.getTime() - WEEK : null
  const found = new Map<string, string>()
  for (const match of text.matchAll(DATE)) {
    const g = match.groups ?? {}
    const month = MONTHS[(g.m1 ?? g.m2 ?? g.m3 ?? '').toLowerCase()]
    const day = Number(g.d1 ?? g.d2)
    let year = Number(g.y1 ?? g.y2 ?? g.y3 ?? g.y4 ?? g.y5)
    let value: string
    let precision: string
    let end: number
    if (day) {
      if (!month) continue
      if (!year) {
        if (!publishedAt) continue
        year = publishedAt.getUTCFullYear()
        // Sin año: del año siguiente solo si cae en los próximos 4 meses.
        const now = publishedAt.getUTCMonth() + 1
        if (month < now && month + 12 - now <= 4) year++
      }
      if (!isRealDay(year, month, day)) continue
      value = `${year}-${pad(month)}-${pad(day)}`
      precision = 'day'
      end = Date.UTC(year, month - 1, day)
    } else if (month) {
      value = `${year}-${pad(month)}`
      precision = 'month'
      end = Date.UTC(year, month, 0)
    } else if (g.s) {
      const season = SEASONS[g.s.toLowerCase()]!
      value = `${year}-${season[0]}`
      precision = 'season'
      end = Date.UTC(year, season[1] + 2, 0)
    } else {
      value = String(year)
      precision = 'year'
      end = Date.UTC(year, 11, 31)
    }
    if (since === null || end >= since) found.set(value, precision)
  }
  return [...found].slice(0, 8).map(([date, precision]) => ({
    date,
    precision,
  }))
}
