/** Studio and director: names only, from sentences about this production. */
import { isEarlier } from './previous.js'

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
    `^(?:[Ss]tudio )?(${NAME}) is (?:animating|producing) the (?:new )?${SHOW}`,
    'u'
  ),
  new RegExp(
    `^(?:Animation(?: [Pp]roduction| [Ss]tudio)?|Studio|Estudio): (${NAME})$`,
    'u'
  ),
  new RegExp(`en el estudio (${NAME})`, 'u'),
]

const clean = (name: string | undefined) => {
  const out = name?.replace(/[.'’-]+$/, '')
  return out && out.length <= 40 ? out : undefined
}

export const productionIn = (lines: string[]) => {
  let studio: string | undefined
  let director: string | undefined
  for (const line of lines) {
    if (isEarlier(line)) continue
    // "(Previous Works) is directing": the credits in brackets are not names.
    const plain = line.replace(/ \([^()]{0,200}\)/g, '')
    const directed = DIRECTING.exec(plain)
    director ??= clean(directed?.[1])
    studio ??= clean(directed?.[2])
    for (const form of STUDIO) studio ??= clean(form.exec(plain)?.[1])
  }
  return { studio, director }
}
