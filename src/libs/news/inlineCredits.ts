/**
 * Credits a feed writes in one line: "Cast Vera: Emi Oka (Foo) Rolf: Ken Abe
 * (Bar)". The feed cuts its text, so a name at the cut is left out.
 */
import type { Claim } from './claims.js'

const NAME = "\\p{Lu}[\\p{L}'’.-]*(?: \\p{Lu}[\\p{L}'’.-]*){0,3}"
const ROLE = "\\p{Lu}[\\p{L}\\d'’.&-]*(?:,? [\\p{L}\\d'’.&-]+){0,5}"
/** Works in brackets, themselves with brackets: "(Foo (TV))". */
const WORKS = '(?: \\((?:[^()]|\\([^()]*\\))*\\))?'
const START = new RegExp(`(?:^|[.!?)…] ?)(Cast|Staff) (?=${ROLE}: )`, 'gu')
const CREDIT = new RegExp(`^(${ROLE}): (${NAME})(${WORKS})(?= |$)`, 'u')
const isCut = (text: string) => /^\s*(?:\.\.\.|…)/.test(text)

/** The words announcing a list, up to its own: "…revealed additional staff". */
const introOf = (before: string, kind: 'cast' | 'staff') => {
  const sentence = before
    .split(/(?<=[.!?]) /)
    .reverse()
    .find((text) => new RegExp(`\\b${kind}\\b`, 'i').test(text))
  const at = sentence?.search(new RegExp(`\\b${kind}\\b`, 'i')) ?? -1
  return sentence ? sentence.slice(0, at + kind.length) : ''
}

export const inlineCreditsIn = (lines: string[]): Claim[] =>
  lines.flatMap((line) =>
    [...line.matchAll(START)].flatMap((start) => {
      const kind = start[1]!.toLowerCase() as 'cast' | 'staff'
      const from = introOf(line.slice(0, start.index + 1), kind)
      const found: Claim[] = []
      let rest = line.slice(start.index + start[0].length)
      for (;;) {
        const hit = CREDIT.exec(rest)
        if (!hit) return found
        const [all, role = '', name = '', works] = hit
        rest = rest.slice(all.length)
        if (isCut(rest) || (!works && /\.$/.test(name))) return found
        rest = rest.trimStart()
        if (role.length > 40 || name.length > 40) continue
        const isStudio = /^(animation production|studio)$/i.test(role)
        found.push({
          kind: isStudio ? 'studio' : kind,
          value: isStudio ? name : `${role}: ${name}`,
          from,
          at: from.length,
        })
      }
    })
  )

const PAIR = new RegExp(
  `\\b[Vv]oice actors? (${NAME})${WORKS}(?:,? and (${NAME})${WORKS})?(.*)$`,
  'u'
)
const ROLES = new RegExp(
  `^ (?:are|is|will be)? ?(?:also )?(?:joining the cast|starring|voicing|playing)(?: as)? (${NAME})(?:,? and (${NAME}), respectively)?`,
  'u'
)

/** "Voice actors A and B are joining the cast as X and Y, respectively." */
export const pairedCastIn = (sentences: string[]): Claim[] =>
  sentences.flatMap((from, index) => {
    const [, one, two, rest = ''] = PAIR.exec(from) ?? []
    const names = [one, two].filter((name): name is string => !!name)
    const roles = ROLES.exec(rest)?.slice(1).filter(Boolean) ?? []
    if (names.length && roles.length === names.length)
      return names.map((name, i) => ({
        kind: 'cast' as const,
        value: `${roles[i]}: ${name}`,
        from,
        at: from.indexOf(names[0]!),
      }))
    // Cut before the roles: the sentence before says what they are.
    const intro = introOf(sentences.slice(0, index).join(' '), 'cast')
    return isCut(rest) && intro
      ? names.map((value) => ({
          kind: 'cast' as const,
          value,
          from: intro,
          at: intro.length,
        }))
      : []
  })
