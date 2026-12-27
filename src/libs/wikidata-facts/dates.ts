import type { Claim, WikiDate } from '../../types/wikidataFacts.js'

/** Older years are placeholders or in-universe calendars, not real dates. */
const MIN_YEAR = 1000

const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')

const pad = (n: number) => String(n).padStart(2, '0')

/** A Wikidata time with its precision; null when coarser than a year. */
export const readDate = ({ time, precision }: Claim): WikiDate | null => {
  const match = /^\+?(\d{4})-(\d{2})-(\d{2})T/.exec(time)
  if (!match) return null
  if (precision !== 9 && precision !== 10 && precision !== 11) return null
  const year = Number(match[1])
  if (year < MIN_YEAR || year > new Date().getUTCFullYear()) return null
  const month = Number(match[2])
  const day = Number(match[3])
  if (precision >= 10 && month === 0) return null
  if (precision === 11 && day === 0) return null
  return { year, month, day, precision }
}

/** `staff.birthday`: `1998-04-03`, `1998-04` or `1998`. */
export const formatBirthday = (date: WikiDate | null): string | null => {
  if (!date) return null
  if (date.precision === 9) return `${date.year}`
  if (date.precision === 10) return `${date.year}-${pad(date.month)}`
  return `${date.year}-${pad(date.month)}-${pad(date.day)}`
}

/** `date_of_birth`: day precision only, midnight UTC. */
export const toTimestamp = (date: WikiDate | null): string | null =>
  date?.precision === 11 ? `${formatBirthday(date)}T00:00:00Z` : null

/** `producer.established` as MAL writes it: `Apr 3, 1998`, `Apr, 1998`. */
export const formatEstablished = (date: WikiDate | null): string | null => {
  if (!date) return null
  if (date.precision === 9) return `${date.year}`
  const month = MONTHS[date.month - 1]
  if (!month) return null
  return date.precision === 10
    ? `${month}, ${date.year}`
    : `${month} ${date.day}, ${date.year}`
}
