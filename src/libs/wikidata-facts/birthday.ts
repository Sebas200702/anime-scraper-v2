/**
 * Agreement between a Wikidata birth date and the birthday already stored:
 * `staff.birthday` (`1998-04-03`, `1998-04`, `1998`) or the birth lines of
 * `character.about` (`April 3rd, 1998`, `3 April (Aries)`), one per line.
 */

/** Markdown and bullet characters around a label. */
const MARKS = '[ \\t\u3000*_#>\u2022\u00b7\u30fb\u2010\u2013\u2014-]*'

const LABELS =
  '(?:birth(?: ?(?:day|date|year|month|season))?(?: (?:date|season))?|date of birth|year of birth|born|dob)'

/** Postgres/JS pattern whose group is the value of a birth line of `about`. */
export const ABOUT_BIRTHDAY_PATTERN = `(?:^|\\n)${MARKS}${LABELS}[ \\t*_]*:[ \\t*_]*([^\\n\\r]*)`

export interface Parts {
  year?: number
  month?: number
  day?: number
}

const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')

const MONTH =
  '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?'
const DAY = '(\\d{1,2})(?:st|nd|rd|th)?'
const YEAR = '(?:,?\\s+(\\d{4})(?:\\s*a\\.?d\\.?)?)?'
const TAIL = '\\s*(?:\\([^)]*\\))?\\.?$'

const ISO = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/
const MONTH_FIRST = new RegExp(`^${MONTH}(?:\\s+${DAY})?${YEAR}${TAIL}`, 'i')
const DAY_FIRST = new RegExp(`^${DAY}\\s+${MONTH}${YEAR}${TAIL}`, 'i')

const num = (value: string | undefined) =>
  value === undefined ? undefined : Number(value)

const month = (name: string) =>
  MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1

/** Null when the text is not one of the known shapes. */
export const parseBirthText = (text: string): Parts | null => {
  const iso = ISO.exec(text)
  if (iso) return { year: num(iso[1]), month: num(iso[2]), day: num(iso[3]) }
  const first = MONTH_FIRST.exec(text)
  if (first?.[1])
    return { month: month(first[1]), day: num(first[2]), year: num(first[3]) }
  const second = DAY_FIRST.exec(text)
  if (second?.[2])
    return {
      day: num(second[1]),
      month: month(second[2]),
      year: num(second[3]),
    }
  return null
}

const agreesWithLine = (
  [year, monthNumber, day]: number[],
  line: string
): boolean => {
  const parts = parseBirthText(line.replace(/^[*_\s]+|[*_\s]+$/g, ''))
  return (
    parts !== null &&
    (parts.year ?? year) === year &&
    (parts.month ?? monthNumber) === monthNumber &&
    (parts.day ?? day) === day
  )
}

/** True without a stored birthday; every part of every line must agree. */
export const agreesWithBirthday = (
  timestamp: string,
  birthday: string | null | undefined
): boolean => {
  const text = birthday?.trim()
  if (!text) return true
  const date = timestamp.slice(0, 10).split('-').map(Number)
  return text.split('\n').every((line) => agreesWithLine(date, line))
}
