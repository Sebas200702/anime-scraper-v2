/**
 * Hechos de un item: valores cortos, nunca frases ni texto de la fuente.
 */
import * as cheerio from 'cheerio'
import type { NewsFacts } from '../../types/news.js'
import { aliasesIn } from './aliases.js'
import { credits } from './credits.js'
import { datedFacts } from './dated.js'
import { announcerIn, castInHeadline, newTitleIn } from './details.js'
import { eventsOf } from './event.js'
import { boundedHtml } from './markup.js'
import { sentencesOf } from './sentences.js'
import { songsIn } from './songs.js'
import { textLines } from './text.js'
import { normalizeUrl } from './url.js'
import { quotedIn } from './work.js'

/** Deja margen bajo el `CHECK` de 8192 bytes de `news_signal.facts`. */
const MAX_FACTS_BYTES = 7500

const YOUTUBE =
  /(?:youtube(?:-nocookie)?\.com\/(?:embed\/|watch\?v=)|youtu\.be\/)([\w-]{11})(?![\w-])/
const SOCIAL =
  /(^|\.)(x\.com|twitter\.com|facebook\.com|instagram\.com|youtube\.com|youtu\.be|tiktok\.com)$/

const officialSite = (html: string): string | undefined => {
  const $ = cheerio.load(html, null, false)
  for (const a of $('a[href]').toArray()) {
    const link = $(a)
    const before = (a.prev as { data?: string } | null)?.data ?? ''
    const labelled =
      /official (web ?)?site|sitio (web )?oficial|web oficial/i.test(
        link.text()
      ) || /(official (web ?)?site|sitio oficial):\s*$/i.test(before)
    const url = labelled ? normalizeUrl(link.attr('href') ?? '') : null
    if (url && url.length <= 200 && !SOCIAL.test(new URL(url).hostname))
      return url
  }
  return undefined
}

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

/** The headline's event and the dates about it. */
const eventFacts = (input: Input, sentences: string[]): NewsFacts => {
  const { events, work, season } = eventsOf(input.title)
  if (!work || !events.length) return {}
  const isNamed = events.some((e) => e === 'new-title' || e === 'new-manga')
  const name = isNamed ? newTitleIn(sentences, work) : undefined
  const said = announcerIn(sentences)
  const about = { events, work, season }
  const dated = datedFacts(input.title, sentences, about, input.publishedAt)
  const aliases = aliasesIn(sentences, work, input.title)
  const music = events.includes('music')
    ? songsIn(input.title, sentences)
    : undefined
  return {
    events,
    eventWork: work,
    ...(aliases.length ? { eventAliases: aliases } : {}),
    ...(music?.songs.length ? { songs: music.songs } : {}),
    ...(music?.isUnnamed ? { unnamedSongs: true } : {}),
    ...(season ? { eventSeason: season } : {}),
    ...(name ? { eventName: name } : {}),
    ...(said ? { announcedBy: said } : {}),
    ...(dated.length ? { dated } : {}),
  }
}

export const extractFacts = (input: Input): NewsFacts => {
  const html = boundedHtml(input.html)
  const lines = textLines(html)
  const facts: NewsFacts = { language: input.language }
  const titles = quotedIn(input.title)
  if (titles.length) facts.titles = titles
  const sentences = sentencesOf(lines)
  const { cast, staff } = credits(lines)
  const named = cast.length ? cast : castInHeadline(input.title)
  if (named.length) facts.cast = named
  if (staff.length) facts.staff = staff
  Object.assign(facts, eventFacts(input, sentences))
  const trailer = YOUTUBE.exec(html)?.[1]
  if (trailer) facts.trailerUrl = `https://www.youtube.com/watch?v=${trailer}`
  const site = officialSite(html)
  if (site) facts.officialSite = site
  return capFacts(facts)
}
