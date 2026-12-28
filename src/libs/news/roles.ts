/** What a date is: without a word of the sentence saying it, nothing. */
import type { NewsDateRole } from '../../types/news.js'
import type { Mention } from './dates.js'

/** Tickets, shipments and campaigns: never a date of the work. */
export const NOISE =
  /\b(tickets?|shipp?(s|ed|ing|ments?)|campaigns?|pre-?orders?|merch\w*|figures?|lottery|goods|giveaway)\b/i
/** What already happened is context. */
export const PAST =
  /\b(premiered|debuted|aired|opened|ran|launched|published|released|began|started|serialized|went on sale|streamed)\b/i
export const BOOK =
  /\b(volumes?|vol\.|blu-?ray|dvd|discs?|box set|tankobon|chapter|issue|magazine)\b/i

/** A volume or issue is dated only when the sentence says it is coming. */
const AHEAD =
  /\b(will|scheduled|slated|set to|releases|goes on sale|will publish|next (issue|chapter))\b/i

const EVENT =
  /\b(event|festival|expo|stage|concert|screening|convention|evento)\b/i
const FILM = /\b(film|movie|theaters|theatrical|cines|película)\b/i

const CUES: [NewsDateRole, RegExp][] = [
  ['broadcast', /\b(airs?|airing|broadcast\w*|emisión)\b/gi],
  ['stream', /\b(stream\w*|exclusively on)\b/gi],
  [
    'premiere',
    /\b(premi[eè]res?|debuts?|starts?|begins?|air(ing|s)?|opens?|estren\w+|llegará|scheduled|slated|arrives?|(anime|season|installment|series|temporada) (in|for|en)|announced for|confirmed for)\b/gi,
  ],
]

/** The cue closest to the date, before it or right after. */
const nearest = (sentence: string, mention: Mention) => {
  let best: { role: NewsDateRole; gap: number } | undefined
  for (const [role, cue] of CUES)
    for (const hit of sentence.matchAll(cue)) {
      const end = hit.index + hit[0].length
      const before =
        mention.start - end + hit[0].match(/( (in|for|en))?$/)![0].length
      const after = hit.index - mention.end
      const gap =
        before >= 0 && before <= 90
          ? before
          : after >= 0 && after <= 30
            ? after
            : null
      if (gap !== null && (!best || gap < best.gap)) best = { role, gap }
    }
  return best?.role
}

const MOVED =
  /\b(?:delay\w*|postponed|pushed back|moved|retrasad[oa]|aplazad[oa])\b[^.;]{0,60}\b(?:to|until|a|hasta)(?: (?:early|late|mid))? ?$/i

/** "delayed from April to October": the new start, told by the delay. */
export const isMovedTo = (sentence: string, { start }: Mention): boolean =>
  MOVED.test(sentence.slice(Math.max(0, start - 90), start))

export const roleOf = (
  sentence: string,
  mention: Mention
): NewsDateRole | undefined => {
  if (NOISE.test(sentence)) return undefined
  if (isMovedTo(sentence, mention)) return 'premiere'
  const lead = sentence.slice(Math.max(0, mention.start - 40), mention.start)
  // "announced on Sunday, December 23": the date of the announcement.
  const isPlain = !/^(in|for|en) /i.test(sentence.slice(mention.start))
  if (isPlain && /\bannounc\w+(?: on| el)?(?: \w+day,?)? $/i.test(lead))
    return 'announcement'
  // "Scheduled to be released" is still to come.
  const done = sentence.replace(
    /\b(?:to|will) be (?:released|published)\b/gi,
    ''
  )
  if (PAST.test(done) || /\bthat (year|month)\b/i.test(sentence))
    return undefined
  if (BOOK.test(sentence)) return AHEAD.test(sentence) ? 'release' : undefined
  if (EVENT.test(sentence)) return 'event'
  const role = nearest(sentence, mention)
  if (
    FILM.test(sentence) &&
    (role === 'premiere' || /\b(release[ds]?|opens?)\b/i.test(sentence))
  )
    return 'film'
  return role
}
