/** Who the news adds, and who the story only names. */
import type { NewsEvent } from '../../types/news.js'
import type { Claim } from './claims.js'

/** A cast story, or words that say somebody joins. */
const JOINS =
  /\b(join(s|ed|ing|ers)?|casts|(is|are|was|were) cast|cast as|add(s|ed|ing|itional)?|newly|replac(es|ed|ing)|takes over|new (?:[\w-]+ )?(?:cast|members?|voices?|actors?|actress(?:es)?|characters?)|se (suma|une)n?|nuev[oa]s?)\b/i
/** "Additional members include …" closes the standing list of a show. */
const STANDING =
  /\badditional (?:cast|staff)(?: members?)?(?: (?:also|also include|includes?))\b/i

/** Being named, or heard in a trailer, makes nobody a new member. */
export const isMember = (
  events: NewsEvent[],
  { kind, from }: Claim
): boolean => {
  if (kind !== 'cast' && kind !== 'staff') return true
  if (events.includes(kind)) return true
  return !STANDING.test(from) && (kind === 'staff' || JOINS.test(from))
}

const NUMBER = 'one two three four five six seven eight nine ten'.split(' ')
/** "Adds 3 Cast Members". */
export const countIn = (headline: string) => {
  const hit =
    /\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)(?: (?:more|new|additional|main|voice|other))* (?:cast|voice|actors?|members?|seiyuu)\b/i.exec(
      headline
    )?.[1]
  return hit ? Number(hit) || NUMBER.indexOf(hit.toLowerCase()) + 1 : undefined
}
