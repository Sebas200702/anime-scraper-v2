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

/** Says only whether the birthday names a year; nothing is written. */
export const readBirthday = (text: string): Outcome => {
  if (UNKNOWN.test(text)) return { skip: 'unknown' }
  const clean = text.replace(ZODIAC, '')
  const numeric = NUMERIC.exec(clean)
  const parts = numeric ? { year: numeric[3] } : parseBirthText(clean)
  if (!parts) return { skip: 'unrecognised' }
  return { value: parts.year ? 'with_year' : 'without_year' }
}
