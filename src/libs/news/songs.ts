/** Theme songs as `artist|song|slot`: names only. */
const NAME =
  "[\\p{Lu}\\d][\\p{L}\\d&.'!×-]*(?: [\\p{Lu}\\d×][\\p{L}\\d&.'!×-]*| no| the){0,4}"
const PERFORMS = new RegExp(
  `(${NAME}) (?:performs?|sings?|will perform)(?: the)? ["“]([^"”]{1,60})["”](?: (opening|ending|insert))?`,
  'gu'
)
/** "Unveils Mono no Aware's Ending Song". */
const OWNED = new RegExp(
  `(?:Unveils?|Previews?|Reveals?|Features?|Streams?) (${NAME})['’]s? (Opening|Ending|Insert|Theme) (?:Theme )?Song`,
  'u'
)
/** Signs that the source does name somebody or something. */
const NAMED = /\bperform\w*|\bsings?\b|\bsung\b|\bby [\p{Lu}]|["“]/u

const clean = (text: string) => text.replace(/\|/g, ' ').trim()

export const songsIn = (title: string, sentences: string[]) => {
  const found = new Map<string, string>()
  for (const sentence of [title, ...sentences])
    for (const [, artist, song, slot] of sentence.matchAll(PERFORMS))
      found.set(clean(song!), `${clean(artist!)}|${clean(song!)}|${slot ?? ''}`)
  const owned = OWNED.exec(title)
  if (!found.size && owned) {
    const slot = owned[2]!.toLowerCase()
    found.set('', `${clean(owned[1]!)}||${slot === 'theme' ? '' : slot}`)
  }
  const songs = [...found.values()].slice(0, 4)
  const isUnnamed = !songs.length && !sentences.some((s) => NAMED.test(s))
  return { songs, isUnnamed }
}
