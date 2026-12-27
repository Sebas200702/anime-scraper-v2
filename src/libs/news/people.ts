/** Studio and director: names only, from sentences about a production. */
import type { Claim } from './claims.js'

const WORD = "\\p{Lu}[\\p{L}\\d&.'’-]*"
const PERSON = `\\p{Lu}[\\p{L}'’.-]*(?: \\p{Lu}[\\p{L}'’.-]*){1,3}`
const NAME = `${WORD}(?:[ /]${WORD}){0,3}`
const SHOW = '(?:anime|series|film|movie|season)'

const DIRECTING = new RegExp(
  `^(${PERSON}) (?:is (?:also )?directing|will direct|directs) (?:the )?(?:new |tv |television )?${SHOW}(?: at (${NAME}))?`,
  'u'
)
const STUDIO = [
  new RegExp(
    `(?:[Tt]he|[Tt]his) (?:new )?${SHOW} (?:is|will be) (?:being )?(?:animated|produced) (?:by|at) (?:studio )?(${NAME})`,
    'u'
  ),
  new RegExp(
    `^(?:[Ss]tudio )?(${NAME}) (?:is (?:animating|producing)|animates|produces|will (?:animate|produce)) the (?:new )?${SHOW}`,
    'u'
  ),
  new RegExp(`en el estudio (${NAME})`, 'u'),
]

const clean = (name: string | undefined) => {
  const out = name?.replace(/[.'’-]+$/, '')
  return out && out.length <= 40 ? out : undefined
}

export const productionIn = (sentences: string[]): Claim[] =>
  sentences.flatMap((from) => {
    // "(Previous Works) is directing": the credits in brackets are not names.
    const plain = from.replace(/ \([^()]{0,200}\)/g, '')
    const directed = DIRECTING.exec(plain)
    const director = clean(directed?.[1])
    const studio =
      clean(directed?.[2]) ??
      STUDIO.map((form) => clean(form.exec(plain)?.[1])).find(Boolean)
    const at = Math.max(0, from.indexOf(studio ?? director ?? ''))
    return [
      ...(director
        ? [{ kind: 'staff' as const, value: `Director: ${director}`, from, at }]
        : []),
      ...(studio ? [{ kind: 'studio' as const, value: studio, from, at }] : []),
    ]
  })
