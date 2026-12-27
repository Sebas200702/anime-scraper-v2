/** Numbers a text writes as words: "eighth volume", "four-episode anime". */
const UNITS =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(
    ' '
  )
const ORDINALS =
  'zeroth first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth'.split(
    ' '
  )

/** The form of a number, for use inside a larger expression. */
export const ORDINAL = `(?:\\d{1,3}(?:st|nd|rd|th)|${ORDINALS.slice(1).join('|')})`
export const COUNT = `(?:\\d{1,3}|${UNITS.slice(1).join('|')})`

export const numberOf = (word: string | undefined): number | undefined => {
  if (!word) return undefined
  const value = word.toLowerCase()
  const digits = Number.parseInt(value, 10)
  if (digits) return digits
  const at = Math.max(UNITS.indexOf(value), ORDINALS.indexOf(value))
  return at > 0 ? at : undefined
}
