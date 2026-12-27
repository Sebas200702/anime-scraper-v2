/**
 * The introduction of an article as a short biography, without the sentences
 * that tell something we never store about a real person.
 */
import { isSensitiveFact } from '../../entity-facts/sensitive.js'

const word = (list: string) => new RegExp(`\\b(?:${list})`, 'i')

const PATTERNS: RegExp[] = [
  // health
  word(
    'ill\\b|illness|disease|cancer|diagnos|surger|hospital|AIDS\\b|HIV\\b|depress|disorder|health|pregnan|injur|addict|suicid|disab|blind\\b|deaf|autis|stroke\\b|tumou?r|covid'
  ),
  // death, its cause and place
  word('died|dies\\b|dying|death|passed away|killed|funeral|murder'),
  // religion
  word(
    'religio|christian|buddhis|muslim|islam|jewish|judaism|catholic|church|faith\\b|baptis|parsi|zoroastr|hindu|converted to'
  ),
  // orientation and sex life
  word(
    'gay\\b|lesbian|bisexual|transgender|queer|homosexual|sexual|LGBT|non-binary|came out\\b'
  ),
  // family and relationships
  word(
    'marri|wife|husband|son\\b|sons\\b|daughter|children|child of|father|mother|parent|sibling|brother|sister|divorc|spouse|partner|girlfriend|boyfriend|relationship|affair\\b|cousin|uncle|aunt\\b|nephew|niece|widow|family'
  ),
  // politics, ethnicity and crime
  word(
    'politic|election|communis|socialis|nationalis|protest|government|activis|boycott|parliament|ethnic|zainichi|descent\\b|ancestry|mixed[- ]race|arrest|convict|prison|drugs?\\b|police|lawsuit|sentenced|charged with|scandal'
  ),
]

const MONTHS =
  'January|February|March|April|May|June|July|August|September|October|November|December'
/** A name after "born", or words that announce another name. */
const OTHER_NAME = [
  new RegExp(`\\bborn (?:as )?(?!(?:${MONTHS}|In|On)\\b)\\p{Lu}`, 'u'),
  /\b(?:born as|real name|birth name|legal name|maiden name|née)\b/i,
]

export const isSensitiveSentence = (sentence: string): boolean =>
  [...PATTERNS, ...OTHER_NAME].some((p) => p.test(sentence)) ||
  isSensitiveFact('occupation', sentence)

/** Brackets hold birth names, dates and readings: all of it goes. */
const withoutBrackets = (text: string): string => {
  const next = text.replace(/\s*(?:\([^()]*\)|（[^（）]*）|\[[^[\]]*\])/g, '')
  return next === text ? text : withoutBrackets(next)
}

/** A sentence that leans on the one before it says nothing on its own. */
const LEANS =
  /^(?:This|These|That|Those|However|Despite|Following|Afterwards)\b/

const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' })
const MAX_CHARS = 1200

/** `null` when what is left would not say who this is. */
export const summaryOf = (intro: string): string | null => {
  let out = ''
  let dropped = false
  let first = true
  for (const paragraph of withoutBrackets(intro).split('\n')) {
    let kept = ''
    for (const { segment } of segmenter.segment(paragraph.trim())) {
      const sentence = segment.trim()
      if (!sentence) continue
      const bad: boolean =
        isSensitiveSentence(sentence) || (dropped && LEANS.test(sentence))
      // The first sentence is the one that names the subject.
      if (first && bad) return null
      first = false
      dropped = bad
      if (bad) continue
      if (out.length + kept.length + sentence.length > MAX_CHARS) break
      kept += kept ? ` ${sentence}` : sentence
    }
    if (kept) out += out ? `\n\n${kept}` : kept
  }
  return out.length >= 40 ? out : null
}
