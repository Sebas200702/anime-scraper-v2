/** Streaming service and region, as `service|region`. */
import { isEarlier } from './previous.js'
import { sentenceAboutShow } from './shows.js'

const SERVICES =
  /\b(Netflix|Crunchyroll|HIDIVE|Disney\+|Hulu|Prime Video|ABEMA|Ani-One)/g
const REGIONS =
  /\b(worldwide|globally|outside(?: of)? Japan|in Japan|in North America|in Southeast Asia|in Latin America|in Asia)\b/i
/** A plan, not a service's name or where something already streamed. */
const PLAN =
  /\b(will (also )?(begin |start )?(stream|be streaming)|to stream)\b/i
/** Past, denied or unknown: nothing is promised. */
const NOT_A_PLAN =
  /\b(streamed|not|yet|unannounced|no (?:international )?streaming)\b/i

export const streamingIn = (sentences: string[], work: string): string[] => {
  const found = new Map<string, string>()
  for (const sentence of sentences) {
    if (!PLAN.test(sentence)) continue
    if (isEarlier(sentence) || NOT_A_PLAN.test(sentence)) continue
    if (!sentenceAboutShow(sentence, work)) continue
    const region = REGIONS.exec(sentence)?.[1] ?? ''
    for (const [, service] of sentence.matchAll(SERVICES))
      found.set(service!, `${service}|${region}`)
  }
  return [...found.values()].slice(0, 4)
}
