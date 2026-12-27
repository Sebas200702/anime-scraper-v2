/** "Name as Character" lines under a line that announces the cast. */
import { isEarlier } from './previous.js'

const NAME = "\\p{Lu}[\\p{L}'’.-]*(?: \\p{Lu}[\\p{L}'’.-]*){0,3}"
const INTRO = /\b(stars?|cast|voiced|voices?|reparto|voces|elenco)\b.{0,80}:$/i
const ROLE = new RegExp(
  `^(?<actor>${NAME})(?: \\([^)]{0,120}\\))? (?:as|como) (?<character>${NAME})(?: \\([^)]{0,120}\\)|, .{0,60})?$`,
  'u'
)

export const castList = (lines: string[]): string[] => {
  const found: string[] = []
  let isInside = false
  for (const line of lines) {
    if (INTRO.test(line)) {
      isInside = !isEarlier(line)
      continue
    }
    const groups = isInside ? ROLE.exec(line)?.groups : undefined
    if (!groups) {
      isInside = false
      continue
    }
    const { actor = '', character = '' } = groups
    if (actor.length <= 40 && character.length <= 40)
      found.push(`${character}: ${actor}`)
  }
  return found.slice(0, 30)
}
