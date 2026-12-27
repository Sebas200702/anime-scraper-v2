/** The labelled lines of a licence post: "Title:", "Author(s):", "Release Date:". */
import { isPerson } from './authors.js'
import type { Claim } from './claims.js'
import { mentionsIn } from './dates.js'
import { norm } from './titles.js'

const TITLE = /^Title: ?(.+)$/i
const AUTHOR = /^Author(?:s|\(s\))?: ?(.{2,120})$/i
const RELEASE = /^Release Date: ?(.{4,80})$/i
const VOLUME = /\bvolume (\d{1,3})\b/i

/** The lines between this title and the next one. */
const ownLines = (lines: string[], work: string): string[] => {
  const isWork = (line: string) => {
    const title = TITLE.exec(line)?.[1]
    return !!title && `${norm(title)} `.startsWith(`${norm(work)} `)
  }
  const start = lines.findIndex(isWork)
  if (start < 0) return []
  const rest = lines.slice(start + 1)
  const next = rest.findIndex((line) => TITLE.test(line))
  return next < 0 ? rest : rest.slice(0, next)
}

const valueOf = (lines: string[], label: RegExp) =>
  lines.flatMap((line) => label.exec(line)?.[1] ?? [])[0]

export const licensedAuthors = (lines: string[], work: string): string[] => {
  const names = (valueOf(ownLines(lines, work), AUTHOR) ?? '')
    .split(/, | and | & /)
    .map((name) => name.trim())
  return names.every(isPerson) ? names : []
}

export const licensedRelease = (lines: string[], work: string): Claim[] => {
  const text = valueOf(ownLines(lines, work), RELEASE) ?? ''
  const [day, ...more] = mentionsIn(text, null)
  const volume = VOLUME.exec(text)?.[1]
  if (!day || more.length || !volume || day.date.startsWith('--')) return []
  const subject = `${work} volume ${volume}`.replace(/\|/g, ' ')
  const value = `release|${day.date}|${subject}`
  return [{ kind: 'dated', value, from: text, at: day.start }]
}
