/** Dates of one start: the fullest value wins, once labels are known. */
import type { NewsNovelty } from '../../types/news.js'
import type { Claim } from './claims.js'

export interface Labelled {
  claim: Claim
  label: NewsNovelty
}

const partsOf = ({ claim }: Labelled) => {
  const [role = '', date = '', subject = ''] = claim.value.split('|')
  const isStart = role === 'premiere' || role === 'broadcast'
  return { role: isStart ? 'start' : role, date, subject }
}

/** "April 5, 2027" says all that "April 2027" says, and more. */
const isWithin = (fine: Labelled, coarse: Labelled) => {
  const [a, b] = [partsOf(fine), partsOf(coarse)]
  return (
    a.role === b.role &&
    a.subject === b.subject &&
    a.date !== b.date &&
    (a.date.startsWith(`${b.date}-`) ||
      (/^\d{4}-\d\d-\d\d$/.test(a.date) && a.date.slice(4) === b.date.slice(1)))
  )
}

const isDay = (date: string) => /^(\d{4}|-)-\d\d-\d\d$/.test(date)

export const refined = (items: Labelled[]): Labelled[] => {
  const dates = items.filter(({ claim }) => claim.kind === 'dated')
  // The day inside the month that is news is the same news.
  for (const item of dates)
    if (item.label === 'unknown')
      if (dates.some((d) => d.label === 'new' && isWithin(item, d)))
        item.label = 'new'
  const isRedundant = (item: Labelled) => {
    const own = partsOf(item)
    return dates.some((other) => {
      if (other === item) return false
      if (isWithin(other, item)) return true
      // Other channels air it later: a series starts once, on its first day.
      const its = partsOf(other)
      return (
        own.role === 'start' &&
        its.role === 'start' &&
        own.subject === its.subject &&
        isDay(own.date) &&
        isDay(its.date) &&
        its.date.length === own.date.length &&
        its.date < own.date
      )
    })
  }
  return items.filter(
    (item) => item.claim.kind !== 'dated' || !isRedundant(item)
  )
}
