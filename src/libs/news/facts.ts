/**
 * Hechos de un item: valores cortos, nunca frases ni texto de la fuente.
 */
import type { NewsFacts } from '../../types/news.js'
import { aboutIn } from './about.js'
import { aliasesIn } from './aliases.js'
import type { Claim } from './claims.js'
import { creditsIn } from './credits.js'
import { datedFacts } from './dated.js'
import { deceasedIn, withoutThem } from './deceased.js'
import { announcerIn, castInHeadline, newTitleIn } from './details.js'
import { eventsOf } from './event.js'
import { inlineCreditsIn, pairedCastIn } from './inlineCredits.js'
import { labelled } from './label.js'
import { licensedAuthors, licensedRelease } from './licensed.js'
import { boundedHtml } from './markup.js'
import { nativeTitleIn } from './nativeTitle.js'
import { officialSite } from './officialSite.js'
import { productionIn } from './people.js'
import { licenseOf } from './publishers.js'
import { launchedName, relationOf } from './relation.js'
import { sentencesOf } from './sentences.js'
import { songsIn } from './songs.js'
import { streamingIn } from './streaming.js'
import { textLines } from './text.js'
import { voicesIn } from './voices.js'
import { quotedIn } from './work.js'

/** Bajo el `CHECK` de 8192 bytes de `news_signal.facts`. */
const MAX_FACTS_BYTES = 7500

const LEAD = 3 // Who announces the news is named at the start.

const YOUTUBE =
  /(?:youtube(?:-nocookie)?\.com\/(?:embed\/|watch\?v=)|youtu\.be\/)([\w-]{11})(?![\w-])/g

/** Recorta listas hasta que el JSON cabe en la columna. */
export const capFacts = (facts: NewsFacts): NewsFacts => {
  const out = structuredClone(facts)
  const size = () => Buffer.byteLength(JSON.stringify(out, null, 1))
  while (size() > MAX_FACTS_BYTES) {
    const longest = Object.values(out)
      .filter(Array.isArray)
      .sort((a, b) => b.length - a.length)[0]
    if (!longest?.length) return {}
    longest.pop()
  }
  return out
}

interface Input {
  title: string
  html: string
  publishedAt: Date | null
  language: string
}

/** The headline's event, and what each sentence says about it. */
const eventFacts = (
  { title, publishedAt }: Input,
  sentences: string[],
  lines: string[],
  videos: Claim[]
): NewsFacts => {
  const { events, work = '', season } = eventsOf(title)
  const isRead = work !== '' && events.length > 0
  const [news] = events
  const isLaunch = news === 'new-manga'
  const name =
    news === 'new-title' || isLaunch
      ? (newTitleIn(sentences, work) ??
        (isLaunch ? launchedName(title, work) : undefined))
      : undefined
  const about = { events, work, season, ...(isLaunch && { name }) }
  const story = { headline: title, sentences, events, season, publishedAt }
  const claims = [
    ...creditsIn(lines),
    ...inlineCreditsIn(lines),
    ...pairedCastIn(sentences),
    ...voicesIn([title, ...sentences]),
    ...castInHeadline(title),
    ...productionIn(sentences),
    ...videos,
    ...(isRead
      ? [
          ...datedFacts(title, sentences, about, publishedAt),
          ...songsIn(title, sentences, work),
          ...streamingIn(title, sentences, work),
          ...licensedRelease(lines, work),
        ]
      : []),
  ]
  const gone = news === 'death' ? [] : deceasedIn([title, ...sentences], claims)
  const facts = labelled(story, withoutThem(claims, gone))
  if (gone.length) facts.deceased = gone
  if (!isRead) return facts
  const said = announcerIn(sentences.slice(0, LEAD))
  const aliases = aliasesIn(sentences, work, title)
  const licensor = licenseOf(title)?.licensor
  const native = nativeTitleIn(lines, work)
  const relation = relationOf(title, work, news!)
  const own = aboutIn(
    { ...about, headline: title, medium: relation.eventMedium, publishedAt },
    sentences,
    licensedAuthors(lines, work)
  )
  return {
    events,
    eventWork: work,
    ...(licensor ? { licensor } : {}),
    ...relation,
    ...(native ? { nativeTitle: native } : {}),
    ...(aliases.length ? { eventAliases: aliases } : {}),
    ...(season ? { eventSeason: season } : {}),
    ...(name ? { eventName: name } : {}),
    ...(said ? { announcedBy: said } : {}),
    ...(own.length ? { about: own } : {}),
    ...facts,
  }
}

/** Foreign markup never stops a run: an unreadable one gives no facts. */
export const extractFacts = (input: Input): NewsFacts => {
  try {
    return factsOf(input)
  } catch (error) {
    console.log(`news: facts not read (${(error as Error).name})`)
    return { language: input.language }
  }
}

const factsOf = (input: Input): NewsFacts => {
  const html = boundedHtml(input.html)
  const lines = textLines(html)
  const facts: NewsFacts = { language: input.language }
  const titles = quotedIn(input.title)
  if (titles.length) facts.titles = titles
  const sentences = sentencesOf(lines)
  // With two different videos, neither is surely the news'.
  const videos = new Set([...html.matchAll(YOUTUBE)].map((m) => m[1]))
  const trailer = [...videos].map((id): Claim => {
    const value = `https://www.youtube.com/watch?v=${id}`
    return { kind: 'trailerUrl', value, from: '', at: 0 }
  })
  const own = videos.size === 1 ? trailer : []
  Object.assign(facts, eventFacts(input, sentences, lines, own))
  const site = officialSite(html)
  if (site) facts.officialSite = site
  return capFacts(facts)
}
