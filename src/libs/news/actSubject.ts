/** Who a headline's act is about: the words before its verb. */
import { tokens } from './titles.js'

/** A trade outlet cited in front of the headline. */
const CITED = /^(?:variety|deadline|reports?):\s*/i

const VERB =
  /\s(?:to (?=go |enter |take )|announces?\b|reveals\b|unveils\b|goes\b|enters\b|takes\b|removes\b|pulls\b|returns?\b|delays\b|delayed\b|postponed\b|marries\b|gets\b|ties the knot\b)/i

/** Words that describe the subject without naming it. */
const GENERIC = new Set(
  'the a an pop rock band idol group unit duo voice actor actress singer creator author artist manga anime light novel tv series franchise film movie studio company'.split(
    ' '
  )
)

const PRINT = /\b(manga|novel|webtoon|creator|author)\b/i
const SCREEN = /\b(anime|film|movie)\b/i

export interface Subject {
  name: string
  isPrint: boolean
  isScreen: boolean
}

export const subjectOf = (title: string): Subject | null => {
  const text = title.replace(CITED, '')
  const at = VERB.exec(text)
  if (!at) return null
  const head = text.slice(0, at.index)
  const name = tokens(head.toLowerCase())
    .filter((t) => !GENERIC.has(t))
    .sort()
    .join(' ')
  return name
    ? { name, isPrint: PRINT.test(head), isScreen: SCREEN.test(head) }
    : null
}

/** "X Manga" and "X Anime" are two subjects. */
const isTwoMedia = (x: Subject, y: Subject) =>
  (x.isPrint && y.isScreen) || (x.isScreen && y.isPrint)

export const sameSubject = (a: string, b: string): boolean => {
  const [x, y] = [subjectOf(a), subjectOf(b)]
  return !!x && !!y && x.name === y.name && !isTwoMedia(x, y)
}

/** Each names something the other does not; a longer name is no proof. */
export const otherSubject = (a: string, b: string): boolean => {
  const [x, y] = [subjectOf(a), subjectOf(b)]
  if (!x || !y) return false
  const [p, q] = [x.name.split(' '), y.name.split(' ')]
  const isApart = p.some((w) => !q.includes(w)) && q.some((w) => !p.includes(w))
  return isApart || isTwoMedia(x, y)
}
