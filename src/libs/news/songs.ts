/** Theme songs as `artist|song|slot`: names only, each with its own slot. */
import type { Claim } from './claims.js'
import { norm } from './titles.js'

const NAME =
  "[\\p{Lu}\\d][\\p{L}\\d&.'!×-]*(?: [\\p{Lu}\\d×][\\p{L}\\d&.'!×-]*| no| the){0,4}"
/** "Unveils Mono no Aware's Ending Song". */
const OWNED = new RegExp(
  `(?:Unveils?|Previews?|Reveals?|Features?|Streams?) (${NAME})['’]s? (Opening|Ending|Insert|Theme) (?:Theme )?Song`,
  'u'
)
const QUOTED = /["“]([^"“”]{1,60})["”]/g
const ABOUT = /\b(song|theme|opening|ending|insert|tema|canción)\b/i
const SLOT = /\b(opening|ending|insert)\b/gi
/** `by the rock band Foo`. */
const BY = new RegExp(
  `^[^"“]{0,70}?\\b(?:by|de|por) (?:[\\p{Ll}-]+ ){0,4}(${NAME})`,
  'u'
)
/** "Emi Oka as Vera performs": the person sings, not the character. */
const PERFORMS = new RegExp(
  `(${NAME})(?: as ${NAME})? (?:will )?(?:performs?|sings?|provides?|interpreta) [^"“]{0,60}$`,
  'u'
)
const OWNS = new RegExp(`(${NAME})['’]s? [^"“]{0,60}$`, 'u')
const WROTE = /\b(written|composed|arranged|penned|produced|directed)\b/i
const REACH = 60

const clean = (text: string) =>
  text.replace(/\|/g, ' ').replace(/[.,]$/, '').trim()

/** The slot word closest to the title, on its own side of any other title. */
const slotOf = (before: string, after: string) => {
  const near: [number, string][] = []
  for (const hit of before.matchAll(SLOT))
    near.push([before.length - hit.index - hit[0].length, hit[0]])
  for (const hit of after.matchAll(SLOT)) near.push([hit.index, hit[0]])
  const [best] = near.sort((a, b) => a[0] - b[0])
  return best && best[0] <= REACH ? best[1].toLowerCase() : ''
}

const inSentence = (from: string, work: string): Claim[] => {
  if (!ABOUT.test(from)) return []
  const titles = [...from.matchAll(QUOTED)]
  return titles.flatMap((title, index) => {
    const song = clean(title[1]!)
    if (!song || norm(song) === norm(work)) return []
    const last = titles[index - 1]
    const before = from.slice(
      last ? last.index + last[0].length : 0,
      title.index
    )
    const end = title.index + title[0].length
    const after = from.slice(end, titles[index + 1]?.index)
    if (!ABOUT.test(before.slice(-REACH)) && !ABOUT.test(after.slice(0, REACH)))
      return []
    const by = BY.exec(after)
    const artist =
      (by && !WROTE.test(by[0]) ? by[1] : undefined) ??
      PERFORMS.exec(before)?.[1] ??
      OWNS.exec(before)?.[1] ??
      ''
    const value = `${clean(artist)}|${song}|${slotOf(before, after)}`
    return [{ kind: 'songs' as const, value, from, at: title.index }]
  })
}

export const songsIn = (
  title: string,
  sentences: string[],
  work: string
): Claim[] => {
  const found = [title, ...sentences].flatMap((s) => inSentence(s, work))
  const owned = OWNED.exec(title)
  if (!owned) return found
  const slot = owned[2]!.toLowerCase().replace('theme', '')
  const isNamed = found.some(({ value }) => value.endsWith(`|${slot}`))
  const value = `${clean(owned[1]!)}||${slot}`
  return isNamed
    ? found
    : [...found, { kind: 'songs', value, from: title, at: owned.index + 1 }]
}
