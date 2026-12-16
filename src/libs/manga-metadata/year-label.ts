import type { ChapterFact } from './types.js'

const MIN_YEAR = 1950
const MAX_YEAR = 2100
const MIN_JUMP = 1_000

/**
 * Whether a chapter number is a year typed in the chapter field (`2019` right
 * after chapter `72`). Long series reach those numbers gradually.
 */
export const isYearLabel = (number: string, previous: number): boolean => {
  const value = Number(number)
  return (
    Number.isInteger(value) &&
    value >= MIN_YEAR &&
    value <= MAX_YEAR &&
    value - previous > MIN_JUMP
  )
}

/** Years among the chapter numbers that only MangaUpdates reports. */
export const findYearLabels = (facts: readonly ChapterFact[]): string[] => {
  const trusted = new Set(
    facts.filter((f) => f.source !== 'mangaupdates').map((f) => f.number)
  )
  const numbers = [...new Set(facts.map((fact) => fact.number))].sort(
    (a, b) => Number(a) - Number(b)
  )
  let previous = 0
  return numbers.filter((number) => {
    if (!trusted.has(number) && isYearLabel(number, previous)) return true
    previous = Number(number)
    return false
  })
}
