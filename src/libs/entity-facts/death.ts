/** A written death date as `YYYY-MM-DD`, `YYYY-MM` or `YYYY`. */
import { isDay } from '../about-facts/values.js'

const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')
const MONTH =
  '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?'
const DAY = '(\\d{1,2})(?:st|nd|rd|th)?'

const PATTERNS: [RegExp, (m: string[]) => [string, string?, string?]][] = [
  [new RegExp(`^${MONTH} ${DAY},? (\\d{4})$`, 'i'), (m) => [m[3]!, m[1], m[2]]],
  [new RegExp(`^${DAY} ${MONTH},? (\\d{4})$`, 'i'), (m) => [m[3]!, m[2], m[1]]],
  [new RegExp(`^${MONTH},? (\\d{4})$`, 'i'), (m) => [m[2]!, m[1]]],
  [/^(\d{4})-(\d{2})-(\d{2})$/, (m) => [m[1]!, m[2], m[3]]],
  [/^(\d{4})$/, (m) => [m[1]!]],
]

const pad = (n: number) => String(n).padStart(2, '0')

export const readDeathDate = (raw: string): string | null => {
  const text = raw
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/[.\s]+$/, '')
    .trim()
  for (const [pattern, parts] of PATTERNS) {
    const match = pattern.exec(text)
    if (!match) continue
    const [y, m, d] = parts([...match])
    const year = Number(y)
    if (year < 1800 || year > new Date().getUTCFullYear()) return null
    if (!m) return `${year}`
    const month = /^\d+$/.test(m)
      ? Number(m)
      : MONTHS.indexOf(m.slice(0, 3).toLowerCase()) + 1
    if (!d) return `${year}-${pad(month)}`
    return isDay(month, Number(d), year)
      ? `${year}-${pad(month)}-${pad(Number(d))}`
      : null
  }
  return null
}
