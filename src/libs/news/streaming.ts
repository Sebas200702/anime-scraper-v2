/** Streaming service and region, as `service|region`. */
import type { Claim } from './claims.js'
import { sentenceAboutShow } from './shows.js'

const SERVICES =
  /\b(Netflix|Crunchyroll|HIDIVE|Disney\+|Hulu|Prime Video|ABEMA|Ani-One)/g
const REGIONS =
  /\b(worldwide|globally|outside(?: of)? Japan|in Japan|in North America|in Southeast Asia|in Latin America|in Asia)\b/i
/** A plan, not a service's name or where something already streamed. */
const PLAN =
  /\b(will (also )?(begin |start )?(stream|be streaming)|to stream)\b/i
/** Denied or unknown: nothing is promised. */
const NOT_A_PLAN = /\b(not|yet|unannounced|no (?:international )?streaming)\b/i

/** "HIDIVE to Stream Foo Anime": the service is the headline's subject. */
const BY_SERVICE = new RegExp(`^${SERVICES.source} to stream\\b`, 'i')

export const streamingIn = (
  headline: string,
  sentences: string[],
  work: string
): Claim[] => {
  const told = readIn(sentences, work)
  const isNamed = BY_SERVICE.test(headline) && told.length === 0
  return isNamed ? readIn([headline], work) : told
}

const readIn = (sentences: string[], work: string): Claim[] =>
  sentences.flatMap((from) => {
    const plan = PLAN.exec(from)
    if (!plan || NOT_A_PLAN.test(from)) return []
    if (!sentenceAboutShow(from, work)) return []
    const region = REGIONS.exec(from)?.[1] ?? ''
    return [...from.matchAll(SERVICES)].map(([, service]) => ({
      kind: 'streaming' as const,
      value: `${service}|${region}`,
      from,
      at: plan.index,
    }))
  })
