/**
 * The headline's event: what happened. Events go by weight; the first is the
 * news. Without an event, the story waits for a person.
 */
import type { NewsEvent } from '../../types/news.js'
import { businessOf, licenseOf } from './publishers.js'
import { designator } from './titles.js'
import { workOf } from './work.js'

const EDITORIAL =
  /\b(review|reseña|rankings?|recap|where to|what chapter|how to|explained|top \d+|best|to watch|\d+ more(?! (?:\w+ )?(?:cast|voice|actors|members|staff))|anticipated|vote|says|explains|defends|defienden|celebrates?|finale|highlights|poll)\b/i

/** An installment, a project, a part or a cour is no season. */
const PARTS = /\b(installment|tv anime|project|part|cour)\b/i
const SEASON =
  '(?:final season|(?:\\d+(?:st|nd|rd|th)|second|third|fourth|fifth) season|season \\d+|temporada(?: \\d+| final)?|new season|nueva temporada|sequel)'
const NEW_SEASON = new RegExp(
  `${SEASON}['’"”]?.{0,30}?\\b(announced|in production|confirmed|green-?lit)\\b|` +
    `\\b(gets?|announces?|confirms?|confirma|anuncia|reveals?)\\b.{0,30}?${SEASON}`,
  'i'
)

/** In order of weight. */
const RULES: [NewsEvent, RegExp][] = [
  ['death', /\b(dies|passes away|passed away|fallece|falleci[oó]|muere)\b/i],
  ['new-season', NEW_SEASON],
  [
    'new-title',
    /\b(announces?|reveals?|unveils?)\b.{0,20}\btitle\b|\btitle (revealed|announced)\b/i,
  ],
  [
    'new-anime',
    /\b(second|third|fourth|2nd|3rd|4th) (installment|tv anime)\b|\bgets?\b.{0,20}\b(anime|adaptation)\b(?! run\b)|\b(anime|adaptation)\b.{0,30}\b(announced|confirmed|in production|green-?lit)\b|\bconfirma (su )?anime\b|\btendrá anime\b/i,
  ],
  [
    'film',
    /\b(film|movie|película)\b.{0,20}\b(announced|confirmed|in production)\b|\b(gets?|announces?|confirms?)\b.{0,30}\b(new )?(film|movie)\b(?!['’]s)/i,
  ],
  [
    'new-manga',
    /\b(launch(es)?|begins?|starts?)\b.{0,60}\b(manga|novel)\b|\b(gets?|tendrá)\b.{0,20}\b(manga|spin-?off)\b/i,
  ],
  [
    'ending',
    /\b(ends|concludes|to end|wraps up|ending in|ceases publication)\b/i,
  ],
  [
    'delay',
    /\b(delay(s|ed)?|postponed|pushed back|retrasad[oa]|aplazad[oa])\b/i,
  ],
  [
    'premiere',
    /\b(premieres?|debuts?|estrena(?! (?:su|un|el|nuevo) (?:\w+ )?(?:episodio|cap[ií]tulo|tráiler|avance|vídeo|video|visual))|estreno)\b|\b(film|movie|película)\b.{0,5}\b(opens|sets|se estrena)\b|\b(winter|spring|summer|fall) 20\d\d\b|\b(for|in) 20\d\d\b/i,
  ],
  ['stream', /\bto stream\b|\bstreams? (on|from)\b/i],
  [
    'trailer',
    /\b(trailer|tráiler|promo(tional)? (video|clip)|promo|pv|video (?:promocional|principal)|teaser(?! (visual|art|image|poster))|avance)\b|\bvideo previews\b|\bposts? \d+(st|nd|rd|th) video\b/i,
  ],
  [
    'music',
    /\b(theme songs?|(opening|ending) (theme|song|video)|soundtrack|insert song|tema (?:musical|principal|de (?:apertura|cierre)))\b/i,
  ],
  [
    'cast',
    /\b(casts|cast(?! (event|comments))|reparto|seiyuu|voice actors?)\b|\bjoins?\b.{0,30}\bcast\b/i,
  ],
  ['staff', /\b(staff|equipo)\b/i],
]

export interface HeadlineEvent {
  events: NewsEvent[]
  work?: string
  season?: string
}

export const eventsOf = (title: string): HeadlineEvent => {
  const work = workOf(title)
  if (work && licenseOf(title)) return { events: ['license'], work }
  if (work && businessOf(title)) return { events: ['business'], work }
  // Without the work, its words ("Love", "License") trigger no rule; and what
  // follows "Ahead of" is context.
  const rest = (work ? title.replace(work, ' ') : title).replace(
    /\b(ahead of|before)\b.*$/i,
    ''
  )
  if (!work || EDITORIAL.test(rest)) return { events: [] }
  let events = RULES.filter(([, rule]) => rule.test(rest)).map(([e]) => e)
  // "Gets Anime Film" is one thing.
  if (events[0] === 'new-season' || /\banime (film|movie)\b/i.test(rest))
    events = events.filter((e) => e !== 'new-anime')
  // "Part 2" or a second installment names no season by itself.
  const season = PARTS.test(rest)
    ? /\bseason (\d+)\b|\b(\d+)(?:st|nd|rd|th) season\b/i
        .exec(title)
        ?.slice(1)
        .find(Boolean)
    : (designator(title) ?? undefined)
  return { events, work, season }
}
