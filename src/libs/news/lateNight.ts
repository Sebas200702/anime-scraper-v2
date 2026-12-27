/**
 * Japanese listings count past midnight: "January 7 at 24:30" is half past
 * twelve in the early morning of January 8.
 */
import type { Mention } from './dates.js'

const AFTER = /^(?:,? ?\d{4})?,? at (2[4-9]):([0-5]\d)(?: (JST))?/

/** The next day; a date without a year keeps none. */
const nextDay = (date: string, publishedAt: Date | null) => {
  const open = date.startsWith('--')
  const year = publishedAt?.getUTCFullYear() ?? 2001
  const day = new Date(`${open ? `${year}-${date.slice(2)}` : date}T00:00:00Z`)
  day.setUTCDate(day.getUTCDate() + 1)
  const next = day.toISOString().slice(0, 10)
  return open ? `--${next.slice(5)}` : next
}

export const lateNight = (
  sentence: string,
  mention: Mention,
  publishedAt: Date | null
): { date: string; time?: string } => {
  const late = AFTER.exec(sentence.slice(mention.end))
  if (!late || !/\d\d-\d\d$/.test(mention.date)) return { date: mention.date }
  const [, hour, minute, zone] = late
  return {
    date: nextDay(mention.date, publishedAt),
    time: zone
      ? `${Number(hour) - 24 || 12}:${minute} a.m. ${zone}`
      : undefined,
  }
}
