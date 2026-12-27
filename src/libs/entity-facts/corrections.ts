/** Rules that show a loaded value to be wrong. */
import { fold } from './values.js'

/**
 * Whether our own credits begin before the stored start year. One year of
 * slack; credits before the person was five are ignored as wrong.
 */
export const startContradicted = (
  start: number,
  birthYear: number | null,
  creditYears: number[]
): boolean => {
  const real = creditYears.filter((y) => !birthYear || y >= birthYear + 5)
  return real.length > 0 && start > Math.min(...real) + 1
}

const SUFFIX =
  /\b(?:productions?|office|promotion|agency|entertainment|pro|inc|co|ltd)\b\.?/gi

/** The company name, among those already stored, that a handle stands for. */
export const mapAgency = (
  handle: string,
  names: Map<string, number>
): string | null => {
  const key = fold(
    handle
      .replace(/^@/, '')
      .replace(
        /(?:\.(?:com|jp|net|co|ne|info|org|tokyo|love|wixsite))+\/?$/i,
        ''
      )
  )
  if (key.length < 3) return null
  const hits = [...names].filter(
    ([name]) => fold(name) === key || fold(name.replace(SUFFIX, '')) === key
  )
  return hits.sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
}
