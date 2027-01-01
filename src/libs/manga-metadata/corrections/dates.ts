/** A stored chapter with a date (`YYYY-MM-DD`). */
export interface DatedChapter {
  readonly number: number
  readonly publishedAt: string
}

const DAY_MS = 86_400_000
/** Releases swap places by a few weeks: batches, late translations. */
const TOLERANCE_DAYS = 45
/** Later chapters out before one that prove its date is of a new upload. */
const WITNESSES = 3
/** More dates than this before the start: the start is the wrong one. */
const MAX_EARLY = 5

const toDay = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY_MS

/**
 * The longest run of chapters whose dates go up with their numbers, as
 * positions in `days`.
 */
const longestOrder = (days: readonly number[]): Set<number> => {
  const best: number[] = []
  const previous: number[] = []
  let last = -1
  for (let i = 0; i < days.length; i++) {
    best[i] = 1
    previous[i] = -1
    for (let j = 0; j < i; j++)
      if (days[j]! <= days[i]! + TOLERANCE_DAYS && best[j]! + 1 > best[i]!) {
        best[i] = best[j]! + 1
        previous[i] = j
      }
    if (last === -1 || best[i]! > best[last]!) last = i
  }
  const kept = new Set<number>()
  for (let i = last; i !== -1; i = previous[i]!) kept.add(i)
  return kept
}

/**
 * Positions whose date comes after that of several later chapters. A chapter
 * is out before the ones that follow it, so the date is of an upload made
 * again. The run above cannot tell: a bulk upload is a long run too.
 */
const findReuploads = (days: readonly number[]): Set<number> => {
  const late = new Set<number>()
  let earliest: number[] = []
  for (let i = days.length - 1; i >= 0; i--) {
    const witness = earliest[WITNESSES - 1]
    if (witness !== undefined && days[i]! > witness + TOLERANCE_DAYS)
      late.add(i)
    earliest = [...earliest, days[i]!].sort((a, b) => a - b).slice(0, WITNESSES)
  }
  return late
}

const findOnce = (
  chapters: readonly DatedChapter[],
  start?: string
): number[] => {
  const first = start ? toDay(start) - TOLERANCE_DAYS : Number.NEGATIVE_INFINITY
  const before = chapters.filter(
    ({ publishedAt }) => toDay(publishedAt) < first
  )
  // A web novel, say, whose start is the day of the printed edition.
  const early = before.length > MAX_EARLY ? [] : before
  const ordered = chapters
    .filter(
      (chapter) =>
        Number.isInteger(chapter.number) &&
        chapter.number > 0 &&
        !early.includes(chapter)
    )
    .sort((a, b) => a.number - b.number)
  const late = findReuploads(
    ordered.map(({ publishedAt }) => toDay(publishedAt))
  )
  const rest = ordered.filter((_, i) => !late.has(i))
  const kept = longestOrder(rest.map(({ publishedAt }) => toDay(publishedAt)))
  return [
    ...early,
    ...ordered.filter((_, i) => late.has(i)),
    ...rest.filter((_, i) => !kept.has(i)),
  ].map(({ number }) => number)
}

/**
 * Chapters whose date cannot be their publication: before the work started,
 * or out of order with the rest (an upload made again years later).
 *
 * @param start - First day of the work, if known
 * @returns Their numbers. Specials (`10.5`) are only checked against `start`:
 * they do come out later than the chapters after them.
 */
export const findWrongDates = (
  chapters: readonly DatedChapter[],
  start?: string
): number[] => {
  const wrong = new Set<number>()
  // Without one false date another may stand out: repeat until none does, so
  // that correcting the stored rows twice changes nothing.
  for (;;) {
    const left = chapters.filter(({ number }) => !wrong.has(number))
    const found = findOnce(left, start)
    if (found.length === 0) return [...wrong]
    for (const number of found) wrong.add(number)
  }
}
