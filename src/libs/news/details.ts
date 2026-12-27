/** Event details read from the body: short names, never sentences. */
import type { Claim } from './claims.js'
import { isEarlier } from './previous.js'

/** Publishers and companies that do announce. An outlet never announces. */
export const COMPANY =
  /(?:Company|Studios?|Entertainment|Corporation|Productions?|Pictures|Inc\.|Aniplex|Kadokawa|Shueisha|Kodansha|Shogakukan|Square Enix|TOHO|Toei Animation|MAPPA|Bandai Namco(?: Filmworks)?)$/
export const OUTLET =
  /news network|myanimelist|anime corner|anime hunch|anmo ?sugoi|ramen/i
const NAME = "\\p{Lu}[\\p{L}\\d&.'-]*(?: \\p{Lu}[\\p{L}\\d&.'-]*){0,4}"
const SAID = new RegExp(
  `(?:^The |^| )(${NAME}) (?:announced|revealed|confirmed)\\b`,
  'u'
)
const SITE =
  /\bofficial (web ?site|X account|Twitter account|YouTube channel)\b[^.]{0,120}?\b(?:announced|revealed|confirmed|presented|streamed)\b/i

const ACCOUNT = new RegExp(
  `\\bofficial (?:X|Twitter) account (?:for|of) (?:the )?(?:manga |light novel |novel )?author (${NAME}) (?:announced|revealed|confirmed)\\b`,
  'u'
)
const KNOWN_COMPANY = new RegExp(
  `\\b(?:[Pp]roduction|[Pp]ublishing) company (${NAME}) (?:announced|revealed|confirmed)\\b`,
  'u'
)

export const announcerIn = (sentences: string[]): string | undefined => {
  for (const sentence of sentences) {
    // Who announced an earlier season, or something long ago, is context.
    if (isEarlier(sentence) || /\b(last year|in 20\d\d)\b/i.test(sentence))
      continue
    const person = ACCOUNT.exec(sentence)?.[1]
    if (person && person.length <= 28)
      return `the official X account of ${person}`
    const company = KNOWN_COMPANY.exec(sentence)?.[1]
    if (company && company.length <= 60) return company
    if (SITE.test(sentence)) return `the official ${SITE.exec(sentence)![1]}`
    const name = SAID.exec(sentence)?.[1]
    if (name && name.length <= 60 && COMPANY.test(name) && !OUTLET.test(name))
      return name
  }
  return undefined
}

const TITLED =
  /\b(?:will be titled|(?:will have|has) the title|titled|title(?: will be| is)|new title(?: is|:)?)\s+["'“‘]?(\p{Lu}[^,;"“”]{1,80}?)["'”’]?(?=\s*(?:[,;]|\.(?:\s|$)|$| and | when ))/u

/** The new name of the work; without it, "reveals the title" is no fact. */
export const newTitleIn = (sentences: string[], work: string) => {
  // "Foo Bar F (Season 4)": the new name before its season.
  const before = new RegExp(
    `\\b(${work.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} [\\p{Lu}\\d][\\p{L}\\d'!.]{0,20}) \\((?:Season \\d+|\\d+(?:st|nd|rd|th) Season)\\)`,
    'u'
  )
  for (const sentence of sentences) {
    if (isEarlier(sentence)) continue
    const suffixed = before.exec(sentence)?.[1]
    if (suffixed) return suffixed
    // "Bar (Bar Side)" is Bar; a date or a place is a clause, not a title.
    const name = TITLED.exec(sentence)?.[1]
      ?.replace(/\s*\([^)]*\)?.*$/, '')
      .replace(/\.$/, '')
    if (
      name &&
      /\bon the\b|\b(issue|magazine|on \w+day)\b|\b(january|february|march|april|may|june|july|august|september|october|november|december) \d/i.test(
        name
      )
    )
      continue
    if (name && name !== work && name.split(' ').length <= 14) return name
  }
  return undefined
}

/** "Anime Casts Jane Roe, John Doe": the headline's names. */
export const castInHeadline = (title: string): Claim[] => {
  const list =
    /\bCasts ((?:\p{Lu}[\p{L}'’.-]* ?){1,4}(?:, (?:\p{Lu}[\p{L}'’.-]* ?){1,4})*)$/u.exec(
      title
    )?.[1]
  return (list?.split(', ') ?? []).map((name) => ({
    kind: 'cast',
    value: name.trim(),
    from: title,
    at: 0,
  }))
}
