/**
 * Sorts the facts of a page: what the article announces stays under its own
 * key; the rest goes to `background` or `unknown` as `kind|value`.
 */
import type { NewsEvent, NewsFacts, NewsNovelty } from '../../types/news.js'
import type { Claim, ClaimKind } from './claims.js'
import { noveltyOf } from './novelty.js'
import { type Labelled, refined } from './refine.js'
import { norm } from './titles.js'

const STARTS: NewsEvent[] = ['premiere', 'delay', 'film', 'stream']
/** The headline events each fact can answer. */
const ANSWERS: Record<ClaimKind, NewsEvent[]> = {
  cast: ['cast'],
  staff: ['staff'],
  studio: ['staff'],
  songs: ['music'],
  streaming: ['stream'],
  dated: STARTS,
  trailerUrl: ['trailer'],
}
/** What is announced today has its first date today. */
const FIRST: NewsEvent[] = [...STARTS, 'new-season', 'new-anime']

const NUMBER = 'one two three four five six seven eight nine ten'.split(' ')
/** "Adds 3 Cast Members". */
const countIn = (headline: string) => {
  const hit =
    /\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)(?: (?:more|new|additional|main|voice|other))* (?:cast|voice|actors?|members?|seiyuu)\b/i.exec(
      headline
    )?.[1]
  return hit ? Number(hit) || NUMBER.indexOf(hit.toLowerCase()) + 1 : undefined
}

export interface Story {
  headline: string
  sentences: string[]
  events: NewsEvent[]
  season?: string
  publishedAt: Date | null
}

/** The part of a value a headline would name. */
const namesOf = ({ kind, value }: Claim): string[] => {
  if (kind === 'cast' || kind === 'staff') return [value.split(': ').at(-1)!]
  if (kind === 'songs') return value.split('|').slice(0, 2)
  return kind === 'studio' || kind === 'streaming' ? [value.split('|')[0]!] : []
}

const isStart = ({ kind, value }: Claim) =>
  kind !== 'dated' || /^(premiere|broadcast|film|stream)\|/.test(value)

/** The coming volume of a series that starts or ends belongs to its news. */
const isBookRelease = ([news]: NewsEvent[], { kind, value }: Claim) =>
  kind === 'dated' &&
  (news === 'ending' || news === 'new-manga') &&
  /^release\|.* (volume|chapter) \d+$/.test(value)

const first = (story: Story, claim: Claim): NewsNovelty => {
  const { headline, sentences, events, season, publishedAt } = story
  if (claim.kind === 'trailerUrl')
    return events.includes('trailer') ? 'new' : 'unknown'
  const isHeadline = claim.from === headline
  const named = namesOf(claim).some(
    (name) => name && ` ${norm(headline)} `.includes(` ${norm(name)} `)
  )
  const worded = noveltyOf(claim, season, publishedAt)
  if (worded !== 'unknown') return worded
  if (isBookRelease(events, claim)) return 'new'
  if (isHeadline || named) return 'new'
  const kinds = claim.kind === 'dated' ? FIRST : ANSWERS[claim.kind]
  const isLead = sentences.slice(0, 2).includes(claim.from)
  return isLead && isStart(claim) && events.some((e) => kinds.includes(e))
    ? 'new'
    : 'unknown'
}

/** One label per value: what any sentence calls known is no news. */
const RANK: NewsNovelty[] = ['background', 'new', 'unknown']

export const labelled = (story: Story, claims: Claim[]): NewsFacts => {
  const found = new Map<string, Labelled>()
  for (const claim of claims) {
    const key = `${claim.kind}|${claim.value}`
    const label = first(story, claim)
    const old = found.get(key)?.label
    if (!old || RANK.indexOf(label) < RANK.indexOf(old))
      found.set(key, { claim, label })
  }
  const all = withoutBare(refined([...found.values()]))
  // "Reveals Ending Song": an opening is not what the headline announces.
  const slots: string[] =
    story.headline.toLowerCase().match(/\b(opening|ending|insert)\b/g) ?? []
  for (const item of all)
    if (item.claim.kind === 'songs' && item.label === 'new' && slots.length)
      if (!slots.includes(item.claim.value.split('|')[2]!))
        item.label = 'unknown'
  // The only answer the page gives to its headline is the news.
  for (const kind of Object.keys(ANSWERS) as ClaimKind[]) {
    if (!story.events.some((e) => ANSWERS[kind].includes(e))) continue
    const own = all.filter(
      ({ claim }) =>
        claim.kind === kind &&
        isStart(claim) &&
        (kind !== 'songs' ||
          !slots.length ||
          slots.includes(claim.value.split('|')[2]!))
    )
    const open = own.filter(({ label }) => label === 'unknown')
    if (open.length === 1 && !own.some(({ label }) => label === 'new'))
      open[0]!.label = 'new'
  }
  // Another number of names than the headline's: some are old, or missing.
  const count = countIn(story.headline)
  const cast = all.filter(
    ({ claim, label }) => claim.kind === 'cast' && label === 'new'
  )
  if (count && count !== cast.length)
    for (const item of cast) item.label = 'unknown'
  return stored(all)
}

/** "Aoi Tanabe" of the headline is "Mira: Aoi Tanabe" of the page. */
const withoutBare = (all: Labelled[]) =>
  all.filter(
    ({ claim }) =>
      claim.kind !== 'cast' ||
      claim.value.includes(': ') ||
      !all.some((other) => other.claim.value.endsWith(`: ${claim.value}`))
  )

const SINGLE: ClaimKind[] = ['studio', 'trailerUrl']

const stored = (all: Labelled[]): NewsFacts => {
  const facts: NewsFacts = { labelled: true }
  const put = (key: string, value: string) => {
    const list = (facts[key] as string[] | undefined) ?? []
    facts[key] = [...list, value].slice(0, 30)
  }
  for (const { claim, label } of all) {
    const { kind, value } = claim
    if (label !== 'new') put(label, `${kind}|${value}`)
    else if (!SINGLE.includes(kind)) put(kind, value)
    else facts[kind] ??= value
  }
  return facts
}
