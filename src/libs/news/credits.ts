/**
 * Cast and staff of a page's lists: known job labels, and names under a line
 * that announces a cast. That line decides what the list is.
 */
import { type Claim, listed } from './claims.js'
import { isEarlier } from './previous.js'

const MAX_PART = 40
/** A caption or two may stand inside a list. */
const MAX_CAPTIONS = 2
const PERSON = "\\p{Lu}[\\p{L}'’.-]*(?: \\p{Lu}[\\p{L}'’.-]*){0,3}"
const ROLE = "\\p{Lu}[\\p{L}'’.-]*(?: [\\p{L}'’.-]+){0,3}"
const CREDIT = new RegExp(
  `^(?<role>${ROLE}(?:, ${ROLE})*): (?<name>${PERSON})(?: \\([^)]*\\))?$`,
  'u'
)
const AS = new RegExp(
  `^(?<name>${PERSON})(?: \\([^)]{0,120}\\))? (?:as|como) (?<role>${PERSON})(?: \\([^)]{0,120}\\)|, .{0,60})?$`,
  'u'
)
const NOT_CREDIT =
  /^(official|source|related|read|also|via|image|synopsis|note)/i
const STAFF =
  /^(chief |assistant )?(director|series composition|script|screenplay|character design(er)?|music|sound director|art director|original (creator|work|story)|animation( production)?|studio)$/i
const STUDIO = /^(animation( production)?|studio)$/i
const CAST_HEADING =
  /^((additional|new|returning|voice|main|supporting|previously announced) )*(voice )?(cast|reparto|elenco)( members)?:?$/i
const CAST_INTRO =
  /\b(stars?|cast|voiced|voices?|members?|names|join(?:s|ed)?|reparto|voces|elenco)\b.{0,120}:$/i

const CAST_TOLD = /\b(cast|voice actors?|reparto|elenco|seiyuu)\b/i

export const creditsIn = (lines: string[]): Claim[] => {
  const found: Claim[] = []
  let intro = ''
  let isCast = false
  let captions = 0
  for (const line of lines) {
    const isHeading = CAST_HEADING.test(line)
    if (isHeading || line.endsWith(':')) {
      intro = line
      isCast = isHeading || CAST_INTRO.test(line)
      captions = 0
      continue
    }
    const g =
      line.length <= 200
        ? (CREDIT.exec(line) ?? (isCast ? AS.exec(line) : null))?.groups
        : undefined
    if (!g?.role || !g.name || NOT_CREDIT.test(g.role)) {
      captions++
      const isText = /[.!?]["'”’)]?$/.test(line) || line.length > 100
      if (isText || captions > MAX_CAPTIONS) {
        // "… revealed three cast members on Monday." may introduce a list.
        isCast = isText && CAST_TOLD.test(line)
        if (isCast) {
          intro = line
          captions = 0
          continue
        }
        // A list of an earlier season keeps its credits until the next heading.
        if (!isEarlier(intro)) intro = ''
      }
      continue
    }
    captions = 0
    if (g.role.length > MAX_PART || g.name.length > MAX_PART) continue
    if (STUDIO.test(g.role)) found.push(listed('studio', g.name, intro))
    else if (STAFF.test(g.role))
      found.push(listed('staff', `${g.role}: ${g.name}`, intro))
    else if (isCast) found.push(listed('cast', `${g.role}: ${g.name}`, intro))
  }
  return found
}
