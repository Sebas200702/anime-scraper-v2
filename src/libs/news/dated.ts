/**
 * Dates of the news work, as `role|value|subject`. Only from sentences
 * about that work and that season.
 */
import type { NewsEvent } from '../../types/news.js'
import { mentionsIn } from './dates.js'
import { BOOK, roleOf } from './roles.js'
import { STARTS, aboutAnime } from './subject.js'
import { designator, norm } from './titles.js'
import { quotedIn } from './work.js'

const WEEK = 7 * 86_400_000
const BOOK_EVENTS: NewsEvent[] = ['new-manga', 'ending']

/** "the anime", "this season", "the third season", "it". */
const REFERS =
  /\b(the|its|this|new|la|el) (new |upcoming |tv |television )?(anime|series|season|film|movie|show|adaptation|installment|sequel|project|manga|novel|temporada|serie)\b|\b(second|third|fourth|final|\d+(st|nd|rd|th)) season\b|^it\b/i

export interface About {
  events: NewsEvent[]
  work: string
  season?: string
}

const aboutWork = (sentence: string, about: About) => {
  const named = ` ${norm(sentence)} `.includes(` ${norm(about.work)} `)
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

const subjectOf = (sentence: string, about: About, role: string) => {
  const volume = /\bvolume (\d+)\b|\b(\d+)(?:st|nd|rd|th) volume\b/i.exec(
    sentence
  )
  const of = about.season ? `${about.work} season ${about.season}` : about.work
  const number = volume?.[1] ?? volume?.[2]
  const subject =
    role === 'release' && number ? `${about.work} volume ${number}` : of
  return subject.replace(/\|/g, ' ')
}

/** The headline goes first: it is about the work by definition. */
export const datedFacts = (
  headline: string,
  sentences: string[],
  about: About,
  publishedAt: Date | null
): string[] => {
  const since = publishedAt?.getTime() ? publishedAt.getTime() - WEEK : null
  const found = new Map<string, string>()
  const isBookNews = about.events.some((e) => BOOK_EVENTS.includes(e))
  for (const [index, sentence] of [headline, ...sentences].entries()) {
    if (index > 0 && !aboutWork(sentence, about)) continue
    if (BOOK.test(sentence) && !isBookNews) continue
    for (const mention of mentionsIn(sentence, publishedAt)) {
      if (since !== null && mention.until !== null && mention.until < since)
        continue
      const role = roleOf(sentence, mention)
      if (!role) continue
      // A headline without the work's words is about it all the same.
      if (
        STARTS.includes(role) &&
        !aboutAnime(sentence, mention, about.work, index === 0)
      )
        continue
      const fact = `${role}|${mention.date}|${subjectOf(sentence, about, role)}`
      found.set(`${role}|${mention.date}`, fact)
    }
  }
  return coarsest([...found.values()]).slice(0, 8)
}

/** "April 2027" is redundant next to a day of that month with the same role. */
const coarsest = (facts: string[]) =>
  facts.filter((fact) => {
    const [role, date] = fact.split('|')
    return !facts.some((other) => {
      const [r, d] = other.split('|')
      return r === role && d!.length > date!.length && d!.startsWith(`${date}-`)
    })
  })
