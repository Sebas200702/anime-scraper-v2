/**
 * What a description says of the work itself, as `kind|value`: its author,
 * publisher, length… True of the work, and never the news.
 */
import type { NewsEvent } from '../../types/news.js'
import { authorsIn } from './authors.js'
import { bookFacts } from './book.js'
import { channelsIn } from './channels.js'
import { type About, aboutWork } from './dated.js'
import { lastChapterIn, lastVolumeIn } from './endings.js'
import { COUNT, numberOf } from './ordinals.js'
import { personFacts } from './person.js'
import { isEarlier } from './previous.js'

const MAX_VALUE = 80
const EPISODES = new RegExp(
  `\\b(${COUNT})[- ]episodes? (?:tv |television )?(?:anime|series|season)\\b`,
  'i'
)
const BOOK: NewsEvent[] = ['ending', 'new-manga', 'license']

interface Told extends About {
  headline: string
  /** `light novel`, `manga`… when the headline says it. */
  medium?: string
  /** The new work, when the headline names another one of its author. */
  name?: string
  publishedAt: Date | null
}

const lengthFacts = (story: Told, sentences: string[]) => {
  if (story.events[0] !== 'ending') return []
  const texts = [story.headline, ...sentences]
  const found = texts.flatMap((text) => lastVolumeIn(text) ?? [])
  const chapter = texts.flatMap((text) => lastChapterIn(text) ?? [])[0]
  return [
    ...(found[0] ? [`lastVolume|${found[0].volume}`] : []),
    ...(found.some(({ isMainStory }) => isMainStory)
      ? ['ends|main story']
      : []),
    ...(chapter ? [`lastChapter|${chapter}`] : []),
  ]
}

const showFacts = (story: Told, sentences: string[]) =>
  sentences
    .filter(
      (text) =>
        !isEarlier(text) &&
        (aboutWork(text, story) || /^The [\w-]+-episode /.test(text))
    )
    .flatMap((text) => {
      const episodes = numberOf(EPISODES.exec(text)?.[1])
      return [
        ...channelsIn(text).map((name) => `channel|${name}`),
        ...(episodes ? [`episodes|${episodes}`] : []),
      ]
    })

export const aboutIn = (
  story: Told,
  sentences: string[],
  /** Those a labelled line names. */
  authors: string[] = []
): string[] => {
  const [event] = story.events
  if (event === 'death') return personFacts(sentences, story)
  if (event === 'business') return []
  const isBook = BOOK.includes(event!)
  const facts = [
    ...(authors.length ? authors : authorsIn(sentences, story)).map(
      (name) => `author|${name}`
    ),
    ...(story.name &&
    story.name !== story.work &&
    /\bauthor\b/i.test(story.headline)
      ? [`authorOf|${story.work}`]
      : []),
    ...lengthFacts(story, sentences),
    ...(isBook ? bookFacts(sentences, story) : showFacts(story, sentences)),
  ]
  return [...new Set(facts)]
    .filter((fact) => !/[<>@]|https?:/.test(fact) && fact.length <= MAX_VALUE)
    .slice(0, 16)
}
