/**
 * Reparto y equipo: solo etiquetas de puesto conocidas y líneas bajo un título
 * de reparto, con tope por valor, para no guardar frases de la fuente.
 */
import { isEarlier } from './previous.js'

const MAX_PART = 40
const PERSON = "\\p{Lu}[\\p{L}'’.-]*(?: \\p{Lu}[\\p{L}'’.-]*){0,3}"
const ROLE = "\\p{Lu}[\\p{L}'’.-]*(?: [\\p{L}'’.-]+){0,3}"
const CREDIT = new RegExp(
  `^(?<role>${ROLE}(?:, ${ROLE})*): (?<name>${PERSON})(?: \\([^)]*\\))?$`,
  'u'
)
const NOT_CREDIT =
  /^(official|source|related|read|also|via|image|synopsis|note)/i
const STAFF =
  /^(chief |assistant )?(director|series composition|script|screenplay|character design(er)?|music|sound director|art director|original (creator|work|story)|animation( production)?|studio)$/i
const CAST_HEADING =
  /^((additional|new|returning|voice|main|supporting) )?(voice )?(cast|reparto|elenco)( members)?:?$/i

export const credits = (lines: string[]) => {
  const cast: string[] = []
  const staff: string[] = []
  let inCast = false
  let isOld = false
  for (const line of lines) {
    // Credits listed under an earlier season's heading are not these.
    if (line.endsWith(':')) isOld = isEarlier(line)
    if (isOld) continue
    if (CAST_HEADING.test(line)) {
      inCast = true
      continue
    }
    const g = line.length <= 160 ? CREDIT.exec(line)?.groups : undefined
    if (!g?.role || !g.name || NOT_CREDIT.test(g.role)) {
      inCast = false
      continue
    }
    if (g.role.length > MAX_PART || g.name.length > MAX_PART) continue
    const value = `${g.role}: ${g.name}`
    if (STAFF.test(g.role)) staff.push(value)
    else if (inCast) cast.push(value)
  }
  return { cast: cast.slice(0, 30), staff: staff.slice(0, 15) }
}
