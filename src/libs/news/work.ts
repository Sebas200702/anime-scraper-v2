/** Which work a headline is about: the name only, never the sentence. */
import { businessOf, licenseOf } from './publishers.js'

const QUOTED = /(?:^|\s)['‘"“](.{2,120}?)['’"”](?=\s|$|[,.:;!?])/g
const SEASON_ONLY = /^(the )?(final|\d+(st|nd|rd|th)|second|third) season$/i

/** 'Ending Song "Tidemark"' quotes a song, not the work. */
const SONG_BEFORE =
  /\b(?:songs?|themes?|opening|ending|single|tema|canción)(?: (?:song|theme))?,? $/i

const workQuoted = (title: string) =>
  [...title.matchAll(QUOTED)].find(
    (m) =>
      !SEASON_ONLY.test(m[1]!) &&
      !SONG_BEFORE.test(title.slice(0, m.index + m[0].indexOf(m[1]!) - 1))
  )?.[1]

export const quotedIn = (text: string): string[] =>
  [...text.matchAll(QUOTED)]
    .map((m) => m[1]!)
    .filter((q) => !SEASON_ONLY.test(q))

/** "X Gets …", "X Season 2 …", "X Anime's …": `X` ends where this starts. */
const AFTER_WORK = new RegExp(
  "\\s(?:(?:(?:tv|web) )?anime(?:'s)?|manga|light novel|webtoon|" +
    "(?:film|movie)(?:'s)?|spin-?off|season \\d+|\\d+(?:st|nd|rd|th) season|" +
    '(?:final|second|third|fourth) season|temporada \\d+|gets?|reveals?|' +
    'teaser|trailer|adds?|sets?|opens|premieres|debuts|heads to|tendrá|' +
    'delayed|postponed|pushed back|(?:opening|ending) (?:theme|song)|' +
    'magazine|ceases|unveils?|announces?|casts|streams|ends|concludes|wraps|delays|' +
    'confirms?|confirma|anuncia|estrena|revela|presenta|muestra|lanza|' +
    'shares|releases|posts|' +
    'to (?:stream|end|expand))(?![\\w-])',
  'i'
)

/** "Anime de Charisma", "El manga de Foo". */
const BEFORE_WORK =
  /^(?:new |(?:el |la )?(?:anime|manga|novela|película|serie) (?:de |del ))/i

const LAUNCH = [
  /\badaptation of (?:.+?['’]s )?(.+?)(?: novel| manga)?$/i,
  /\b(?:launch(?:es)?|begins?|starts?)(?: new| a new)? (.+?)(?: manga| novel)$/i,
]
const STREAMS =
  /^(?:hidive|netflix|crunchyroll|hulu|disney\+?) to stream (.+?)(?: anime)?(?: (?:worldwide|globally|outside .+|in .+))?$/i
const PERSON = [
  /\b(?:creator|director|actor|actress|author|composer|artist|seiyuu) (.+?) (?:dies|passes|passed)\b/i,
  /^(.+?) (?:dies|passes away|passed away)\b/i,
]

const clean = (name: string | undefined): string | undefined => {
  const out = name
    ?.replace(/^.*?\b(?:company|studios?)['’]s /i, '')
    .replace(/[\s,:;–-]+$/, '')
    .trim()
  return out && out.length >= 2 && out.length <= 120 ? out : undefined
}

export const workOf = (title: string): string | undefined => {
  const quoted = workQuoted(title)
  if (quoted) return clean(quoted)
  const own = licenseOf(title)?.work ?? businessOf(title)
  if (own) return clean(own)
  for (const re of PERSON) {
    const person = re.exec(title)?.[1]
    if (person) return clean(person)
  }
  const streamed = STREAMS.exec(title)?.[1]
  if (streamed) return clean(streamed)
  for (const re of LAUNCH) {
    const hit = re.exec(title)?.[1]
    if (hit) return clean(hit)
  }
  const at = AFTER_WORK.exec(title)
  return at
    ? clean(title.slice(0, at.index).replace(BEFORE_WORK, ''))
    : undefined
}
