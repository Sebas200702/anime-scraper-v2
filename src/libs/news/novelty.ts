/**
 * Does a sentence announce its fact, recall it, or neither? Only wording and
 * position count: with signs of both, or of none, nothing is known.
 */
import type { NewsNovelty } from '../../types/news.js'
import { mentionsIn } from './dates.js'
import { isEarlier } from './previous.js'
import { designator } from './titles.js'

const KNOWN =
  /\b(previously|already|formerly|originally|returning|repris\w+|once again|so far|first announced|last (year|month)|returns? (as|to)|back as|earlier(?! (today|this week))|previamente|regresan?|vuelven?|repiten?|ya (había|habían|fue|se))\b|\b(starred|voiced|directed|animated|produced|performed|sang)\b(?! by| at)|\b(premiered|aired|concluded)\b/i

const TELLS =
  '(?:announc|reveal|unveil|confirm)(?:e?s|ed|ing)|anunci(?:a|ó|an|aron)|revel(?:a|ó|an|aron)|confirm(?:a|ó|an|aron)'
/** What makes the fact after it news. */
const BEFORE = new RegExp(
  `\\b(?:${TELLS}|newly|adds?|added|additional|will be titled|joins?|joined|joining|joiners|se (?:suma|une)n?|` +
    'new(?: [\\w-]+)? (?:cast|staff|members?|voices?|actors?|actress(?:es)?|characters?|songs?|theme|opening|ending|date)|' +
    'nuev[oa]s?(?: [\\p{L}-]+)? (?:miembros?|voces|seiyuu|reparto|tema|canción|opening|ending|fecha))(?!\\p{L})',
  'giu'
)
/** "… was announced", "… joins the cast": news of the fact before it. */
const AFTER =
  /^[^.;]{0,80}?\b((was|were|has been|have been|is|are) (also |now |newly )?(announced|revealed|confirmed|unveiled|added)|(is |are |has |have |will )?join(s|ed|ing)?|(ha|han) sido (anunciad|revelad|confirmad)|se (suma|une)n?)\b/i
/** After these the sentence speaks of something else. */
const APART =
  /\b(which|who|whose|ahead of|before|when|while|where|after|alongside|que ya|cuy[oa]s?|junto a)\b|, (set|slated|scheduled|based|airing|premiering)\b|\b(visuals?|trailers?|videos?|teasers?|posters?|artwork|illustrations?|website|commercials?|image|tráiler|imagen)\b(?! and\b| y\b|,)/i

const KNOWN_BEFORE =
  /\b(?:previously|already|first|earlier) (?:announced|revealed|confirmed|unveiled)\b/gi

/** The announcement verb governs the fact, not a visual "for the anime". */
const isTold = (text: string, at: number): boolean => {
  // "Previously announced" announces nothing; the length stays.
  const from = text.replace(KNOWN_BEFORE, (hit) => ' '.repeat(hit.length))
  const hit = [...from.slice(0, at).matchAll(BEFORE)].at(-1)
  if (hit) {
    const between = from.slice(hit.index + hit[0].length, at)
    const object = between.split(/\b(?:that|que)\b/).at(-1)!
    if (!APART.test(object)) return true
  }
  const after = AFTER.exec(from.slice(at))
  return !!after && !APART.test(after[0])
}

const DAY = 86_400_000

/** "announced on March 3" in a December article: known since then. */
const isToldLongAgo = (from: string, publishedAt: Date | null): boolean => {
  if (!publishedAt?.getTime()) return false
  const now = publishedAt.getTime()
  return mentionsIn(from, null).some((mention) => {
    const lead = from.slice(0, mention.start + 3)
    if (!/\bannounced(?: back)?(?: on| in)?(?: \w+day,?)? \S*$/i.test(lead))
      return false
    if (/^(in|for) 20/i.test(from.slice(mention.start))) return false
    const [, year, month, day] =
      /^(\d{4}|-)-(\d\d)(?:-(\d\d))?$/.exec(mention.date) ?? []
    if (!month) return false
    const years = [
      publishedAt.getUTCFullYear(),
      publishedAt.getUTCFullYear() - 1,
    ]
    return !years.some((guess) => {
      const of = Number(year) || guess
      const end = Date.UTC(of, Number(month) - (day ? 1 : 0), Number(day ?? 0))
      return Math.abs(now - end) <= (day ? 10 : 31) * DAY
    })
  })
}

/** The sentence without its dates: "January 7" is no season. */
const undated = (from: string) =>
  mentionsIn(from, null).reduceRight(
    (text, m) => text.slice(0, m.start) + text.slice(m.end),
    from
  )

export const noveltyOf = (
  { from, at }: { from: string; at: number },
  season: string | undefined,
  publishedAt: Date | null
): NewsNovelty => {
  const other = designator(undated(from))
  if (other && other !== season) return season ? 'background' : 'unknown'
  // An old announcement is no news, however it is worded.
  if (isToldLongAgo(from, publishedAt)) return 'background'
  const isKnown = isEarlier(from) || KNOWN.test(from)
  const isNews = isTold(from, at)
  if (isKnown === isNews) return 'unknown'
  return isNews ? 'new' : 'background'
}
