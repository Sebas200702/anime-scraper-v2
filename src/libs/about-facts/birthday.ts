/**
 * The birthday to store: the day of the biography, joined with the year saved
 * from the cleared dates when the biography names none. Doubt means nothing.
 */
import type { AboutRow, Parsed } from '../../types/aboutFacts.js'
import { isDay } from './values.js'

/** Their saved year contradicts Wikidata (L9). */
const DOUBTFUL = new Set([171, 464, 1251, 13084, 16914, 17525, 142111])

/** Smaller years are eras or ages, not birth years. */
const MIN_YEAR = 100

export type Birthday = { value: string } | { skip: string }

/** Every part both sides name must be equal. */
const agrees = (date: string, birthday: string): boolean =>
  birthday.startsWith('--')
    ? date.slice(5) === birthday.slice(2)
    : date.startsWith(birthday)

export const birthdayFor = (
  row: AboutRow,
  parsed: Parsed | undefined,
  savedYear: number | undefined
): Birthday | null => {
  // A line that is there but unreadable or contradictory is a doubt.
  const doubt =
    parsed && 'skip' in parsed && !['unknown', 'empty'].includes(parsed.skip)
      ? parsed.skip
      : null
  const text = parsed && 'value' in parsed ? String(parsed.value) : null
  if (!parsed && savedYear === undefined) return null
  if (DOUBTFUL.has(row.id)) return { skip: 'known_doubtful' }
  if (doubt) return { skip: doubt }

  const year =
    savedYear !== undefined && savedYear >= MIN_YEAR
      ? String(savedYear).padStart(4, '0')
      : null
  let value = text
  if (text === null) {
    if (savedYear === undefined)
      return { skip: (parsed as { skip: string }).skip }
    if (!year) return { skip: 'doubtful_year' }
    // A full date says more than its year.
    if (row.dateOfBirth) return { skip: 'has_date' }
    value = year
  } else if (text.startsWith('--')) {
    if (year) {
      const [month, day] = text.slice(2).split('-').map(Number)
      if (!isDay(month as number, day as number, Number(year)))
        return { skip: 'not_leap_year' }
      value = `${year}-${text.slice(2)}`
    }
  } else if (year && !text.startsWith(year)) {
    return { skip: 'year_conflict' }
  }
  if (row.dateOfBirth && !agrees(row.dateOfBirth, value as string))
    return { skip: 'date_conflict' }
  return { value: value as string }
}

export const shapeOf = (value: string): string => {
  if (value.startsWith('--')) return 'day_without_year'
  if (value.length === 10) return 'full_date'
  return value.length === 7 ? 'month_and_year' : 'year_only'
}
