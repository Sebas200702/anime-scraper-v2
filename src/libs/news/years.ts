/**
 * The year of a date the text gives without one, from the day it was
 * published: a start or a release is the next one, an announcement the last
 * one. More than half a year away it could be either, and is left out.
 */
import type { NewsFacts } from '../../types/news.js'

const DAY = 86_400_000
const NEAR = 180 * DAY
/** The article of a release may come out some days after it. */
const LATE = 7 * DAY
const OPEN = /^--(\d\d)(?:-(\d\d))?$/

export const withYear = (
  date: string,
  publishedAt: Date | null,
  isPast = false
): string | null => {
  const [, month, day] = OPEN.exec(date) ?? []
  if (!month) return date
  const now = publishedAt?.getTime()
  if (!now) return null
  const [before, after] = isPast ? [NEAR, DAY] : [LATE, NEAR]
  const year = publishedAt!.getUTCFullYear()
  const found = [year - 1, year, year + 1].filter((guess) => {
    const from = Date.UTC(guess, Number(month) - 1, Number(day ?? 1))
    const to = day ? from : Date.UTC(guess, Number(month), 0)
    return to >= now - before && from <= now + after
  })
  return found.length === 1 ? `${found[0]}${date.slice(1)}` : null
}

const dated = (item: string, publishedAt: Date | null) => {
  const [role = '', date = '', ...rest] = item.split('|')
  const year = withYear(date, publishedAt, role === 'announcement')
  return year ? [role, year, ...rest].join('|') : null
}

/** Every date of the facts with its year, or gone. */
export const datesWithYear = (
  facts: NewsFacts,
  publishedAt: Date | null
): NewsFacts => {
  const out = { ...facts }
  const set = (key: string, prefix: string) => {
    if (!Array.isArray(out[key])) return
    const list = (out[key] as string[]).flatMap((item) => {
      if (!item.startsWith(prefix)) return [item]
      const value = dated(item.slice(prefix.length), publishedAt)
      return value ? [`${prefix}${value}`] : []
    })
    if (list.length) out[key] = [...new Set(list)]
    else delete out[key]
  }
  set('dated', '')
  set('background', 'dated|')
  set('unknown', 'dated|')
  return out
}
