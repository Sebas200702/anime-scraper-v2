/** Ages, blood types and birthdays, in the shapes the columns already use. */
import type { Outcome } from '../../types/aboutFacts.js'
import { parseBirthText } from '../wikidata-facts/birthday.js'
import { mapBloodType } from '../wikidata-facts/values.js'

const UNKNOWN =
  /^(?:unknown|unkown|n\/a|secret|none|unrevealed|undisclosed|unspecified|\?+[ a-z]{0,6}$|[-—]+$)/i

const APPROXIMATE =
  /^(?:~|≈|>|<|about|around|approx|over|under|at least|early|late|mid|nearly|almost|a little|roughly|est\b|estimated|appears|looks)|\d0'?s\b|\?$/i

/** Unknown or approximate, whatever the field. */
export const vague = (text: string): Outcome | null => {
  if (UNKNOWN.test(text)) return { skip: 'unknown' }
  if (APPROXIMATE.test(text)) return { skip: 'approximate' }
  return null
}

const INTEGER = '(\\d{1,3}(?:,\\d{3})+|\\d{1,9})'
const YEARS = '(?:[ -]?(?:years?[ -]old|years?|yrs?|y/o)(?: of age)?)?'
const AGE = new RegExp(`^${INTEGER}(\\+)?${YEARS}$`, 'i')
const AGE_RANGE = new RegExp(`^(\\d{1,6}) ?[-–—~] ?(\\d{1,6})${YEARS}$`, 'i')
const MAX_AGE = 1_000_000

export const readAge = (text: string): Outcome => {
  const unsure = vague(text)
  if (unsure) return unsure
  const exact = AGE.exec(text)
  if (exact) {
    const years = Number(exact[1]?.replaceAll(',', ''))
    return years > MAX_AGE
      ? { skip: 'implausible' }
      : { value: `${years}${exact[2] ?? ''}` }
  }
  const range = AGE_RANGE.exec(text)
  if (range) {
    const [from, to] = [Number(range[1]), Number(range[2])]
    return from < to && to <= MAX_AGE
      ? { value: `${from}-${to}` }
      : { skip: 'several_values' }
  }
  if ((text.match(/\d+/g)?.length ?? 0) > 1 && !/\(\d{4}\)$/.test(text))
    return { skip: 'several_values' }
  return { skip: /\d/.test(text) ? 'qualified' : 'unrecognised' }
}

export const readBloodType = (text: string): Outcome => {
  const unsure = vague(text)
  if (unsure) return unsure
  const label = text
    .replace(/^type /i, '')
    .replace(/ type$/i, '')
    .replace(/ ?\((?:rh)? ?([+-])\)$/i, '$1')
  const letter = mapBloodType(label)
  if (letter) return { value: letter }
  const several = /^(?:AB|A|B|O) ?(?:[,/;&]|or\b|and\b|→)/i.test(text)
  if (several) return { skip: 'several_values' }
  return { skip: /\(/.test(text) ? 'qualified' : 'not_abo' }
}

const ZODIAC =
  /,? (?:aries|taurus|gemini|cancer|leo|virgo|libra|scorpio|sagittarius|capricorn|aquarius|pisces)$/i
const NUMERIC = /^(\d{1,2})[/.](\d{1,2})(?:[/.](\d{4}))?$/

const pad = (n: number, size = 2) => String(n).padStart(size, '0')

/** A day that exists; without a year, 29 February does. */
export const isDay = (month: number, day: number, year = 2000): boolean => {
  const date = new Date(Date.UTC(2000, month - 1, day))
  date.setUTCFullYear(year, month - 1, day)
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

/** `10/21` or `21/10`; `04/05` could be either, so it is neither. */
const readNumeric = (match: RegExpExecArray) => {
  const [a, b] = [Number(match[1]), Number(match[2])]
  if (a <= 12 && b <= 12 && a !== b) return null
  const year = match[3] ? Number(match[3]) : undefined
  return a <= 12 ? { month: a, day: b, year } : { month: b, day: a, year }
}

/** `YYYY-MM-DD`, `YYYY-MM`, `YYYY` or `--MM-DD`. */
export const readBirthday = (text: string): Outcome => {
  if (UNKNOWN.test(text)) return { skip: 'unknown' }
  const clean = text.replace(ZODIAC, '')
  const numeric = NUMERIC.exec(clean)
  const parts = numeric ? readNumeric(numeric) : parseBirthText(clean)
  if (numeric && !parts) return { skip: 'ambiguous_date' }
  if (!parts) return { skip: 'unrecognised' }
  const { year, month, day } = parts
  const monthDay = month && day ? `${pad(month)}-${pad(day)}` : null
  if (day !== undefined && !(month && isDay(month, day, year)))
    return { skip: 'unrecognised' }
  if (year === undefined)
    return monthDay ? { value: `--${monthDay}` } : { skip: 'unrecognised' }
  if (monthDay) return { value: `${pad(year, 4)}-${monthDay}` }
  if (month === undefined) return { value: pad(year, 4) }
  return month >= 1 && month <= 12
    ? { value: `${pad(year, 4)}-${pad(month)}` }
    : { skip: 'unrecognised' }
}
