/** Other names the source gives the work, to recognize it. */
import { norm } from './titles.js'

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const SPINOFF =
  /spin-?off (?:manga|novel) (\p{Lu}[\p{L}'!-]*(?: \p{Lu}[\p{L}'!-]*){1,5}) (?:is|gets)\b/u

const BRACKETED = /\( ?(\p{Lu}[^()]{5,60}?) ?\)/gu

/** The brackets of a designer hold other works: kin share a word. */
const isKin = (parent: string, work: string) => {
  const words = new Set(norm(work).split(' '))
  return norm(parent)
    .split(' ')
    .some((word) => word.length > 3 && words.has(word))
}

/** A spin-off's news also goes by the name of what it comes from. */
export const aliasesIn = (
  sentences: string[],
  work: string,
  title: string
): string[] => {
  const isSpinoff = /spin-?off/i.test(title)
  const bare = escape(work.replace(/[!.]+$/, ''))
  const paren = new RegExp(`${bare}!? \\( ?([^()]{3,80}?) ?\\)`, 'i')
  const found = new Set<string>()
  for (const sentence of sentences) {
    const other = paren.exec(sentence)?.[1]
    if (other && /\p{L}{3}/u.test(other) && !/season|\d{4}/i.test(other))
      found.add(other)
    const spinoff = SPINOFF.exec(sentence)?.[1]
    if (spinoff) found.add(spinoff)
    if (isSpinoff)
      for (const [, parent] of sentence.matchAll(BRACKETED))
        if (parent!.split(' ').length >= 3 && isKin(parent!, work))
          found.add(parent!)
  }
  return [...found].slice(0, 3)
}
