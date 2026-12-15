import { parseChapterNumber } from '../manga-providers/chapter-number.js'

/** Widest range a single release may bundle (`c.1-50`) before it is distrusted. */
const MAX_RANGE = 50
const RANGE = /^(\d{1,5})\s*[-~]\s*(\d{1,5})$/

/**
 * Chapter numbers a release label covers: `232` → `['232']`, `10.5` →
 * `['10.5']`, `1-3` → `['1', '2', '3']`. Extras, oneshots and wide or
 * reversed ranges yield `[]` (dropped, never guessed).
 */
export const chapterNumbersOf = (label: unknown): string[] => {
  if (typeof label !== 'string' && typeof label !== 'number') return []
  const text = String(label).trim()
  const range = RANGE.exec(text)
  if (range) {
    const from = Number(range[1])
    const to = Number(range[2])
    if (to < from || to - from > MAX_RANGE) return []
    return Array.from({ length: to - from + 1 }, (_, i) => String(from + i))
  }
  const single = parseChapterNumber(text)
  return single === undefined || text.includes('-') ? [] : [single]
}
