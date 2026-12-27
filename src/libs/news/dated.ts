/**
 * Dates of the news work, as `role|value|subject`. Only from sentences
 * about that work and that season.
 */
import type { NewsEvent } from '../../types/news.js'
import { mentionsIn } from './dates.js'
import { lateNight } from './lateNight.js'
import { BOOK, roleOf } from './roles.js'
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
}

const isNamed = (sentence: string, work: string) =>
  ` ${norm(sentence)} `.includes(` ${norm(work)} `)

const aboutWork = (sentence: string, about: About) => {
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
      // "the manga" may be another one on the page: a book needs the name.
      if (role === 'release' && index > 0 && !isNamed(sentence, about.work))
        continue
      if (
        STARTS.includes(role) &&
        !aboutAnime(sentence, mention, about.work, index === 0)
      )
        continue
      const { date, time: early } = lateNight(sentence, mention, publishedAt)
      const fact = `${role}|${date}|${subjectOf(sentence, about, role)}`
      const key = `${role}|${date}`
      const time = role === 'release' ? undefined : (early ?? timeIn(sentence))
      // A later sentence without the hour does not take it away.
      if (time) found.set(key, `${fact}|${time}`)
      else if (!found.has(key)) found.set(key, fact)
    }
  }
  return firstStart(coarsest([...found.values()])).slice(0, 8)
}

/** Other channels air it later: a series starts once, on its first day. */
const firstStart = (facts: string[]) => {
  const dayOf = (fact: string) => {
    const [role, date = '', subject] = fact.split('|')
    const isStart = role === 'premiere' || role === 'broadcast'
    const isDay = /^(\d{4}|-)-\d\d-\d\d$/.test(date)
    return isStart && isDay ? { date, subject } : undefined
  }
  return facts.filter((fact) => {
    const own = dayOf(fact)
    return !facts.some((other) => {
      const its = dayOf(other)
      return own && its && own.subject === its.subject && its.date < own.date
    })
  })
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
