/** Do two headlines without a common event read report one act? */
import { otherSubject, sameSubject, subjectOf } from './actSubject.js'
import { designator, norm, tokens } from './titles.js'

const MONTH =
  'january|february|march|april|may|june|july|august|september|october|november|december'

/** Acts one subject does once in a few days. None takes another object. */
const ONCE: RegExp[] = [
  /\b(?:announces? (?:(?:his|her|their) )?marriage|marries|gets married|ties the knot)\b/i,
  /\b(?:announces?(?: an?)?(?: indefinite)? hiatus|(?:go|goes) on(?: an?)?(?: [\w-]+)? hiatus)\b(?! (?:of|for)\b)/i,
  /\b(?:enters?|prepare for|heads into)(?: its| the)? (?:final|last) arc\b/i,
]

/** The day it moves to, with nothing but episodes between verb and day. */
const MOVED_TO = new RegExp(
  '\\b(?:returns?(?: on)?|(?:delays?(?: episodes? [\\d–-]+)?|delayed|postponed|pushed back) to) ' +
    `((?:${MONTH}) \\d{1,2})\\b`,
  'i'
)
const REMOVES = /\b(takes down|removes|pulls)\b/i
const NEW_GAME = /\bnew game\b/i
const STREAMS = new RegExp(
  '^(hidive|netflix|crunchyroll|hulu|disney\\+?) (?:to )?(?:exclusively )?streams? ' +
    '(.+?)(?: anime)?(?: (?:starting|from|worldwide|globally|outside|' +
    `(?:in|on) (?=${MONTH}))\\b.*)?$`,
  'i'
)

/** Words that say nothing about which news it is. */
const COMMON = new Set(
  'the a an of to in on for and with its from at by as new game announces reveals takes down removes pulls anime manga'.split(
    ' '
  )
)

const numbers = (title: string, isYear: boolean) =>
  tokens(title)
    .flatMap((t) => /^(\d+)(st|nd|rd|th)?$/i.exec(t)?.[1] ?? [])
    .filter((n) => /^20\d\d$/.test(n) === isYear)
    .sort()
    .join()

/** Years and other numbers apart: only one headline may say either. */
const agree = (a: string, b: string) =>
  [true, false].every((isYear) => {
    const [x, y] = [numbers(a, isYear), numbers(b, isYear)]
    return !x || !y || x === y
  })

/** Telling words two headlines share beyond who acts. */
const beyondActor = (a: string, b: string) => {
  const actor = new Set(subjectOf(a)?.name.split(' '))
  const words = new Set(norm(b).split(' '))
  return new Set(
    norm(a)
      .split(' ')
      .filter((t) => words.has(t) && !actor.has(t) && !COMMON.has(t))
  ).size
}

const movedTo = (a: string, b: string) => {
  const [x, y] = [MOVED_TO.exec(a)?.[1], MOVED_TO.exec(b)?.[1]]
  return !!x && !!y && norm(x) === norm(y)
}

/** One actor may remove, or announce, two things: they must share more. */
const sameObject = (a: string, b: string) => {
  if (REMOVES.test(a) && REMOVES.test(b)) {
    const figure = numbers(a, false)
    return !!figure && figure === numbers(b, false) && beyondActor(a, b) >= 3
  }
  return NEW_GAME.test(a) && NEW_GAME.test(b) && beyondActor(a, b) >= 2
}

const streamed = (a: string, b: string) => {
  const [x, y] = [STREAMS.exec(a), STREAMS.exec(b)]
  return (
    !!x && !!y && norm(x[1]!) === norm(y[1]!) && norm(x[2]!) === norm(y[2]!)
  )
}

const inBoth = (a: string, b: string) =>
  ONCE.some((act) => act.test(a) && act.test(b))

/** Both report an act, about another subject or on another service. */
export const otherAct = (a: string, b: string): boolean => {
  const [x, y] = [STREAMS.exec(a)?.[1], STREAMS.exec(b)?.[1]]
  if (x && y && norm(x) !== norm(y)) return true
  return inBoth(a, b) && otherSubject(a, b)
}

export const sameAct = (a: string, b: string): boolean => {
  const [x, y] = [designator(a), designator(b)]
  if (x && y && x !== y) return false
  if (streamed(a, b)) return true
  if (!sameSubject(a, b)) return false
  // Episode numbers differ here; the day is the fact.
  if (movedTo(a, b)) return true
  if (!agree(a, b)) return false
  return inBoth(a, b) || sameObject(a, b)
}
