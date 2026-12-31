/**
 * ¿Dos items son el mismo hecho? Ante la duda, historias separadas.
 */
import type { NewsEvent, NewsStoryType } from '../../types/news.js'
import { sameEvent } from './sameEvent.js'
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

/** Volumen 4 y volumen 5, o temporada 2 y 3, nunca son lo mismo. */
const numbers = (title: string) => {
  const season = designator(title)
  const found = tokens(title).flatMap(
    (t) => /^(\d+)(st|nd|rd|th)?$/i.exec(t)?.[1] ?? []
  )
  return [...new Set(season ? [...found, season] : found)].sort().join()
}

/** Puntaje de "mismo hecho"; 0 = distintos. */
export const sameStory = (a: Signal, b: Signal): number => {
  // Una fuente no publica dos veces el mismo hecho.
  if (a.sourceId === b.sourceId) return 0
  const x = significant(a.title)
  const y = significant(b.title)
  const shared = common(a.title, b.title)
  const similarity = shared / Math.max(1, x.size + y.size - shared)
  // With an event read in both, the event decides, not likeness.
  if (a.events?.length && b.events?.length)
    return sameEvent(a, b) ? 2 + similarity : 0
  const [na, nb] = [numbers(a.title), numbers(b.title)]
  if (na && nb && na !== nb) return 0
  const sameEntity = a.entities.some((e) => b.entities.includes(e))
  // Dos obras confirmadas y distintas: el parecido del titular engaña.
  if (!sameEntity && a.entities.length && b.entities.length) return 0
  const quotes = compareQuotes(a.title, b.title)
  // Two episodes or songs of one series.
  if (quotes.clash) return 0
  if (sameEntity && a.type === b.type && EVENT.has(a.type))
    return 1 + similarity
  const comparable = a.type === b.type || [a.type, b.type].includes('other')
  if (!comparable) return 0
  if (shared >= 4 && similarity >= 0.6) return similarity
  // A title quoted by both, with the same numbers and more words in common.
  const isQuoted =
    na === nb && quotes.rest && common(...quotes.rest) >= AROUND_QUOTE
  return isQuoted ? similarity : 0
}
