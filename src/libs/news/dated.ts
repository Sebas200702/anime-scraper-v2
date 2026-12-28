/**
 * Dates of the news work, as `role|value|subject`. Only from sentences
 * about that work and that season.
 */
import type { NewsEvent } from '../../types/news.js'
import type { Claim } from './claims.js'
import { mentionsIn } from './dates.js'
import { lateNight } from './lateNight.js'
import { ORDINAL, numberOf } from './ordinals.js'
import { BOOK, isMovedTo, roleOf } from './roles.js'
import { STARTS, aboutAnime } from './subject.js'
import { designator, norm } from './titles.js'
import { quotedIn } from './work.js'

const WEEK = 7 * 86_400_000
const BOOK_EVENTS: NewsEvent[] = ['new-manga', 'ending', 'license']

/** "the anime", "this season", "the third season", "it". */
const REFERS =
  /\b(the|its|this|new|la|el) (new |upcoming |tv |television )?(anime|series|season|film|movie|show|adaptation|installment|sequel|project|manga|novel|temporada|serie)\b|\b(second|third|fourth|final|\d+(st|nd|rd|th)) season\b|^it\b/i

export interface About {
  events: NewsEvent[]
  work: string
  season?: string
  /** The new work, when the headline names another one of its author. */
  name?: string
}

const isNamed = (sentence: string, work: string) =>
  ` ${norm(sentence)} `.includes(` ${norm(work)} `)

export const aboutWork = (sentence: string, about: About) => {
  const named = isNamed(sentence, about.work)
  if (/\bfirst (season|installment)\b/i.test(sentence)) return false
  // "on January 7." ends in a number that is no season.
  const undated = mentionsIn(sentence, null).reduceRight(
    (text, m) => text.slice(0, m.start) + text.slice(m.end),
    sentence
  )
  const season = designator(undated)
  if (season && season !== about.season) return false
  if (named) return true
  const others = quotedIn(sentence).some((q) => norm(q) !== norm(about.work))
  return !others && REFERS.test(sentence)
}

/** "The 64th and final chapter", "The first volume": of the news' series. */
const EDGE = /^The (?:first|\S+ and (?:final|last)) (?:volume|chapter)\b/i

const PART = new RegExp(
  `\\b(?<u1>volume|chapter) (?<n1>\\d{1,3})\\b|\\b(?<n2>${ORDINAL}) (?:and (?:final|last) )?(?<u2>volume|chapter)\\b`,
  'i'
)

const subjectOf = (sentence: string, about: About, role: string) => {
  const part = PART.exec(sentence)?.groups
  const of = about.season ? `${about.work} season ${about.season}` : about.work
  const number = numberOf(part?.n1 ?? part?.n2)
  const unit = (part?.u1 ?? part?.u2)?.toLowerCase()
  const subject =
    role === 'release' && number
      ? `${about.name ?? about.work} ${unit} ${number}`
      : of
  return subject.replace(/\|/g, ' ')
}

const TIME =
  /\b(\d{1,2}(?::\d\d)?(?: ?[ap]\.?m\.)? (?:JST|EST|EDT|PST|PDT|GMT|UTC|CET))\b/g

/** One hour with its zone; with two, neither is this date's for sure. */
const timeIn = (sentence: string) => {
  const found = [...sentence.matchAll(TIME)]
  return found.length === 1 ? found[0]![1] : undefined
}

/** The headline goes first: it is about the work by definition. */
export const datedFacts = (
  headline: string,
  sentences: string[],
  about: About,
  publishedAt: Date | null
): Claim[] => {
  const since = publishedAt?.getTime() ? publishedAt.getTime() - WEEK : null
  const found: Claim[] = []
  /** One value per date, with its hour when any sentence gives one. */
  const values = new Map<string, string>()
  const isBookNews = about.events.some((e) => BOOK_EVENTS.includes(e))
  for (const [index, sentence] of [headline, ...sentences].entries()) {
    const isOwnBook = isBookNews && EDGE.test(sentence)
    if (index > 0 && !isOwnBook && !aboutWork(sentence, about)) continue
    if (BOOK.test(sentence) && !isBookNews) continue
    for (const mention of mentionsIn(sentence, publishedAt)) {
      if (since !== null && mention.until !== null && mention.until < since)
        continue
      const role = roleOf(sentence, mention)
      if (!role) continue
      // A headline without the work's words is about it all the same.
      // "the manga" may be another one on the page: a book needs the name.
      const isNamedHere = index === 0 || isNamed(sentence, about.work)
      if (role === 'release' && !isOwnBook && !isNamedHere) continue
      if (
        STARTS.includes(role) &&
        !(about.events[0] === 'delay' && isMovedTo(sentence, mention)) &&
        !aboutAnime(sentence, mention, about.work, index === 0)
      )
        continue
      const { date, time: early } = lateNight(sentence, mention, publishedAt)
      const fact = `${role}|${date}|${subjectOf(sentence, about, role)}`
      const time = role === 'release' ? undefined : (early ?? timeIn(sentence))
      const old = values.get(fact)
      if (!old || (old === fact && time))
        values.set(fact, time ? `${fact}|${time}` : fact)
      found.push({
        kind: 'dated',
        value: fact,
        from: sentence,
        at: mention.start,
      })
    }
  }
  return found.map((claim) => ({ ...claim, value: values.get(claim.value)! }))
}
