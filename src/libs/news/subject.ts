/**
 * A start date is kept only with a positive link between the verb and the
 * anime itself in one clause. Anything not known to be the anime drops it.
 */
import type { NewsDateRole } from '../../types/news.js'
import type { Mention } from './dates.js'
import { norm } from './titles.js'

const REF = '(?:WORK|anime|series|season|film|movie|show|installment|sequel)'
/** Words a subject about the anime itself may be made of. */
const PART =
  `(?:${REF}|it|the|its|this|a|an|new|upcoming|tv|television|web|original|` +
  "second|third|fourth|fifth|sixth|final|\\d+(?:st|nd|rd|th)|season \\d+|of|'s|and|also|then|now)"
const STATE =
  '(?: (?:is|are|was|will|has|have|be|been|being|also|now|then|officially|' +
  'currently|first|scheduled|slated|set|expected|to|begin|begins|start|starts|started))*'
const SUBJECT = `^(?:${PART} )*(?:WORK|anime|series|season|film|movie|show|installment|sequel|it)(?: (?:${PART}))*${STATE}`
const VERB =
  '(premiere|premieres|debut|debuts|air|airs|airing|broadcasting|open|opens|' +
  'arrive|arrives|streaming|stream|streams|start|starts|begin|begins)'
const OBJECT =
  '(?: (?:in|on|at|from|in japanese|theaters|cinemas|japan|worldwide|date|for|' +
  'is|are|will|be|set|scheduled|slated|airing|broadcasting|streaming)|$)'

/** The anime is the subject of the verb. */
const DIRECT = new RegExp(`${SUBJECT} ${VERB}\\b(?=${OBJECT})`)
/** "the premiere of the anime is set for". */
const OF = new RegExp(
  `^(?:the )?(?:premiere|debut|broadcast) of (?:${PART} )*${REF}\\b`
)
/** "the anime's premiere is". */
const OWN = new RegExp(`^(?:${PART} )*${REF}'s (?:premiere|debut|broadcast)\\b`)
/** "Netflix will stream the series". */
const PLATFORM = new RegExp(
  '^(?:it|netflix|crunchyroll|hidive|hulu|disney|prime video|abema) (?:will )?' +
    `(?:also )?(?:begin |start )?(?:to )?stream(?:s|ing)? (?:${PART} )*${REF}\\b`
)
/** "the anime will receive a second season in". */
const RECEIVES = new RegExp(
  `\\b(?:receive|get|gets|receives) (?:a|its) (?:${PART} )*(?:season|anime|installment) (?:in|for|date)\\b`
)
/** "el anime de WORK … confirmó su estreno para el 7 de enero". */
const SPANISH =
  /\b(?:anime|serie|temporada|película|WORK) [^,]{0,160}?\b(?:estreno (?:para|en|será)|se estren(?:a|ará)|llegará)(?: (?:el|en|para))* date\b/
const HEADLINE =
  /\bpremi[eè]re\b|\bdebuts?\b|\b(anime|season|installment|series|film|movie) (in|for)\b|\b(announced|confirmed|green-?lit) for\b|\bto stream\b.{0,80}\bfrom\b/i

const OTHER =
  /\b(exhibit\w*|pop-?up|shops?|stores?|caf[eé]|website|web site|auditions?|songs?|singles?|album|games?|app|concert|stage play|museum|collab\w*|merch\w*|goods|radio|livestream|manga|novel|delay\w*|postpon\w*|videojuegos?|juegos?|canción|exposición|tiendas?|cafetería|novela|obra|concierto)(?!\p{L})/iu

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** "X announced that …": who said it is not the subject. */
const SAID =
  /^.*?\b(?:announced|revealed|confirmed|reported|said|says)\b[^,]{0,30}?\bthat /i
/** "…, its official website announced Friday". */
const SAID_AFTER =
  /, (?:its|the|an?) [^,]{0,60}\b(?:announced|revealed|confirmed|said)\b[^,]*$/i
const DATE_LEAD = /^(?:(?:on|in|starting|from|beginning) )?DATE,? /i

const prepared = (sentence: string, mention: Mention, work: string) => {
  const marked = `${sentence.slice(0, mention.start)}DATE${sentence.slice(mention.end)}`
  // "on MBS, CBC, and BS-TBS on DATE": the list is not a new clause.
  const listed = marked.replace(
    /\bon (?:[A-Z][\w+-]*(?: [A-Z][\w+-]*)*, )+and (?=[A-Z])/g,
    'on '
  )
  const clause =
    listed
      .split(/;|\bbut\b|\bwhile\b|\bas the\b|, and (?!on )|, with /i)
      .find((part) => part.includes('DATE')) ?? ''
  return clause
    .replace(SAID, '')
    .replace(SAID_AFTER, '')
    .trim()
    .replace(DATE_LEAD, '')
    .replace(/’/g, "'")
    .replace(new RegExp(`(?:[A-Z][\\w.'-]* ){0,3}manga (?=will receive)`), '')
    .replace(new RegExp(escape(work.replace(/’/g, "'")), 'gi'), 'WORK')
}

const flat = (text: string) =>
  text
    .replace(/WORK/g, ' WORK ')
    .replace(/'s\b/g, " 's ")
    .replace(/[^\p{L}\p{N}' ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/\bwork\b/g, 'WORK')
    .replace(/ 's\b/g, "'s")

export const aboutAnime = (
  sentence: string,
  mention: Mention,
  work: string,
  isHeadline: boolean
): boolean => {
  if (isHeadline) {
    const rest = sentence.replace(work, ' ')
    return !OTHER.test(rest) && HEADLINE.test(rest)
  }
  const clause = prepared(sentence, mention, work)
  if (OTHER.test(clause.replace(/\b\w+'s (?=\w+ manga)/g, ''))) return false
  const text = flat(clause)
  if (!norm(text)) return false
  return [DIRECT, OF, OWN, PLATFORM, SPANISH].some((re) => re.test(text))
    ? true
    : RECEIVES.test(text) && new RegExp(`\\b${REF}\\b`).test(text)
}

export const STARTS: NewsDateRole[] = [
  'premiere',
  'broadcast',
  'film',
  'stream',
]
