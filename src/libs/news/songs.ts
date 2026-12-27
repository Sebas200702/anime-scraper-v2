/** Theme songs as `artist|song|slot`: names only. */
import { isEarlier } from './previous.js'

const NAME =
  "[\\p{Lu}\\d][\\p{L}\\d&.'!×-]*(?: [\\p{Lu}\\d×][\\p{L}\\d&.'!×-]*| no| the){0,4}"
const PERFORMS = new RegExp(
  `(${NAME}) (?:performs?|sings?|will perform)(?: the)?(?: (?:anime|series|show|film)['’]s)?(?: (opening|ending|insert))?(?: theme)?(?: song)?,? ["“]([^"”]{1,60})["”](?: (opening|ending|insert))?`,
  'gu'
)
/** "Unveils Mono no Aware's Ending Song". */
const OWNED = new RegExp(
  `(?:Unveils?|Previews?|Reveals?|Features?|Streams?) (${NAME})['’]s? (Opening|Ending|Insert|Theme) (?:Theme )?Song`,
  'u'
)
/** Signs that the source does name somebody or something. */
const NAMED = /\bperform\w*|\bsings?\b|\bsung\b|\bby [\p{Lu}]|["“]/u

/** 'theme song "Title" (translation) by Artist'. */
const BY = new RegExp(
  `(?:([Oo]pening|[Ee]nding|[Ii]nsert) )?(?:[Tt]heme )?[Ss]ong,? ["“]([^"”]{1,60})["”](?: \\([^()]{0,60}\\))? by (${NAME})`,
  'gu'
)

const clean = (text: string) => text.replace(/\|/g, ' ').trim()

export const songsIn = (title: string, sentences: string[]) => {
  const found = new Map<string, string>()
  for (const sentence of [title, ...sentences])
    for (const [, artist, before, song, after] of isEarlier(sentence)
      ? []
      : sentence.matchAll(PERFORMS)) {
      const slot = before ?? after ?? ''
      found.set(clean(song!), `${clean(artist!)}|${clean(song!)}|${slot}`)
    }
  for (const sentence of [title, ...sentences])
    for (const [, kind, song, artist] of isEarlier(sentence)
      ? []
      : sentence.matchAll(BY)) {
      const name = artist!.replace(/\.$/, '')
      const slot = kind?.toLowerCase() ?? ''
      found.set(clean(song!), `${clean(name)}|${clean(song!)}|${slot}`)
    }
  const owned = OWNED.exec(title)
  if (!found.size && owned) {
    const slot = owned[2]!.toLowerCase()
    found.set('', `${clean(owned[1]!)}||${slot === 'theme' ? '' : slot}`)
  }
  const songs = [...found.values()].slice(0, 4)
  const isUnnamed = !songs.length && !sentences.some((s) => NAMED.test(s))
  return { songs, isUnnamed }
}
