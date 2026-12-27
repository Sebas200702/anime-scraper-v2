/** Lo que un item debe cumplir para poder escribirse. */
import { isRealDay } from '../../libs/news/dates.js'
import type { NewsItem } from '../../types/news.js'

const MAX_URL = 2000

const realDate = (value: unknown) => {
  const day = /^(\d{4})-(\d\d)-(\d\d)$/.exec(String(value))
  return !day || isRealDay(Number(day[1]), Number(day[2]), Number(day[3]))
}

/** Motivo del descarte, o `null` si el item sirve. */
export const invalidItem = (item: NewsItem): string | null => {
  if (item.url.length > MAX_URL) return 'url demasiado larga'
  if (!/^https?:\/\//i.test(item.url)) return 'url sin http(s)'
  const year = item.publishedAt?.getUTCFullYear()
  if (year !== undefined && !(year >= 1990 && year <= 2100))
    return 'fecha de publicación imposible'
  const { dated } = item.facts
  if (
    Array.isArray(dated) &&
    !dated.every((fact) => realDate(String(fact).split('|')[1]))
  )
    return 'fecha imposible'
  return null
}
