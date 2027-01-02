/**
 * ¿Dos items son el mismo hecho? Ante la duda, historias separadas.
 */
import type { NewsEvent, NewsStoryType } from '../../types/news.js'
import { otherAct, sameAct } from './sameAct.js'
import { sameEvent } from './sameEvent.js'
import { sameEpisode, sameProject } from './sameName.js'
import { compareQuotes } from './sameQuote.js'
import { designator, tokens } from './titles.js'

export const GROUP_WINDOW_DAYS = 3

export interface Signal {
  sourceId: string
  type: NewsStoryType
  title: string
  /** `anime:123`, solo enlaces confirmados. */
  entities: string[]
  /** From the event read in the headline; the first one rules. */
  events?: NewsEvent[]
  season?: string
  /** The work's name and catalog entries, to recognize it. */
  works?: string[]
}

/** Tipos que describen un hecho puntual de una obra. */
const EVENT = new Set<NewsStoryType>([
  'announcement',
  'date',
  'trailer',
  'cast',
  'music',
])

const FILLER = new Set(
  'the a an of to in on for and with its is at by as new anime manga news de la el los las del en un una y con por para su al'.split(
    ' '
  )
)

/** Words to share outside a title both headlines quote. */
const AROUND_QUOTE = 3

const significant = (title: string) =>
  new Set(
    tokens(title)
      .map((t) => t.toLowerCase())
      .filter((t) => !FILLER.has(t))
  )

const common = (a: string, b: string) => {
  const y = significant(b)
  return [...significant(a)].filter((t) => y.has(t)).length
}

/** A death or an interview is never joined by another act. */
const ALONE = new Set<NewsStoryType>(['obituary', 'interview'])

/** Volumen 4 y volumen 5, o temporada 2 y 3, nunca son lo mismo. */
const numbers = (title: string) => {
  const season = designator(title)
  const found = tokens(title).flatMap(
    (t) => /^(\d+)(st|nd|rd|th)?$/i.exec(t)?.[1] ?? []
  )
  return [...new Set(season ? [...found, season] : found)].sort().join()
}

export interface Verdict {
  score: number
  /** An event or an act decided, not likeness or a shared work. */
  isDecided: boolean
}

const APART: Verdict = { score: 0, isDecided: false }
const decided = (score: number): Verdict => ({ score, isDecided: true })
const likely = (score: number): Verdict => ({ score, isDecided: false })

/** Puntaje de "mismo hecho"; 0 = distintos. */
export const judge = (a: Signal, b: Signal): Verdict => {
  // Una fuente no publica dos veces el mismo hecho.
  if (a.sourceId === b.sourceId) return APART
  const x = significant(a.title)
  const y = significant(b.title)
  const shared = common(a.title, b.title)
  const similarity = shared / Math.max(1, x.size + y.size - shared)
  // With an event read in both, the event decides, not likeness.
  if (a.events?.length && b.events?.length)
    return sameEvent(a, b) ? decided(2 + similarity) : APART
  const sameEntity = a.entities.some((e) => b.entities.includes(e))
  const isProject = sameProject(a.title, b.title)
  // Dos obras confirmadas y distintas: el parecido del titular engaña.
  const isTwoWorks = !sameEntity && a.entities.length && b.entities.length
  if (isTwoWorks && !isProject) return APART
  const quotes = compareQuotes(a.title, b.title)
  // Two episodes or songs of one series.
  if (quotes.clash) return APART
  const isAct =
    isProject || sameEpisode(a.title, b.title) || sameAct(a.title, b.title)
  if (isAct && !ALONE.has(a.type) && !ALONE.has(b.type))
    return decided(1 + similarity)
  // The act is known and its subject is not: likeness has no say.
  if (!sameEntity && otherAct(a.title, b.title)) return APART
  const [na, nb] = [numbers(a.title), numbers(b.title)]
  if (na && nb && na !== nb) return APART
  if (sameEntity && a.type === b.type && EVENT.has(a.type))
    return likely(1 + similarity)
  const comparable = a.type === b.type || [a.type, b.type].includes('other')
  if (!comparable) return APART
  if (shared >= 4 && similarity >= 0.6) return likely(similarity)
  // A title quoted by both, with the same numbers and more words in common.
  const isQuoted =
    na === nb && quotes.rest && common(...quotes.rest) >= AROUND_QUOTE
  return isQuoted ? likely(similarity) : APART
}

/** Puntaje de "mismo hecho"; 0 = distintos. */
export const sameStory = (a: Signal, b: Signal): number => judge(a, b).score
