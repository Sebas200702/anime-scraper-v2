/** People a story calls dead: they join nothing, whatever the headline says. */
import type { Claim } from './claims.js'

const NAME = "\\p{Lu}[\\p{L}'’-]*(?: \\p{Lu}[\\p{L}'’-]*){1,2}"
/** "Late" of a person, not of a night, a month or a year. */
const LATE =
  "\\b[Ll]ate(?![-’']| (?:night|last|this|on|in|at|by|\\d|spring|summer|fall|autumn|winter|january|february|march|april|may|june|july|august|september|october|november|december)\\b)"
const GONE = '[Dd]eceased|[Ff]allecid[oa]|[Dd]ifunt[oa]'
/** Nothing that opens another clause or names somebody else in between. */
const NEAR = '(?:(?!\\b(?:and|y|with|con)\\b)[^.;:,]){0,60}'
const CALLED = new RegExp(`\\b(?:[Tt]he late|${GONE}) (${NAME})`, 'gu')
const DIED =
  '(?:died|dies|passed away|passes away|falleci[oó]|fallece|muri[oó])\\b'
const TRIBUTE =
  /\bposthumous\w*|\bpóstum\w+|\bin (?:loving )?memory of\b|\bdeceased\b|\ben memoria de\b/i

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const isGone = (name: string, texts: string[]): boolean => {
  const family = name.split(' ').at(-1)!
  const own = `(?<!\\p{L})${escape(family)}(?!\\p{L})`
  const before = new RegExp(
    `(?:${LATE}|\\b(?:${GONE}))${NEAR} ${escape(name)}`,
    'iu'
  )
  // Another full name between the two is who died.
  const after = new RegExp(
    `${own}(?:(?!\\p{Lu}[\\p{L}'’-]+ \\p{Lu})[^.;]){0,90}?\\b${DIED}`,
    'u'
  )
  return texts.some(
    (text) =>
      before.test(text) ||
      after.test(text) ||
      (TRIBUTE.test(text) && text.includes(name))
  )
}

export const deceasedIn = (texts: string[], claims: Claim[]): string[] => {
  const known = claims
    .filter(({ kind }) => kind === 'cast' || kind === 'staff')
    .map(({ value }) => value.split(': ').at(-1)!)
    .filter((name) => name.includes(' '))
  const called = texts.flatMap((text) =>
    [...text.matchAll(CALLED)].map(([, name]) => name!)
  )
  return [
    ...new Set([...known.filter((name) => isGone(name, texts)), ...called]),
  ].slice(0, 5)
}

/** Facts without the people who died: they are told by a person. */
export const withoutThem = (claims: Claim[], names: string[]): Claim[] =>
  claims.filter(({ value }) => !names.some((name) => value.includes(name)))
