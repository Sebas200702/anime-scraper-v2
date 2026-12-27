/**
 * The first paragraph of an article as a short biography: as written, or not
 * at all when it tells something we never store about a real person.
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
  new RegExp(`\\bborn(?: as|:)? (?!(?:${MONTHS}|In|On)\\b)\\p{Lu}`, 'u'),
  /\b(?:(?:stage|pen) name (?:of|for)|born as|real name|birth name|legal name|maiden name|née|né)(?!\p{L})/iu,
  /本名/,
]

export const namesAnother = (text: string): boolean =>
  OTHER_NAME.some((p) => p.test(text))

export const isSensitive = (text: string): boolean =>
  PATTERNS.some((p) => p.test(text)) || isSensitiveFact('occupation', text)

/**
 * Takes a birth or other name out of the brackets after the subject's name,
 * the one change made to the text.
 */
const withoutBirthName = (text: string): string =>
  text.replace(/\s*[(（]([^()（）]*)[)）]/g, (whole, inside: string) => {
    if (!namesAnother(inside)) return whole
    const kept = inside
      .split(';')
      .map((part) =>
        namesAnother(part)
          ? part
              .split(',')
              .filter((piece) => !namesAnother(piece))
              .join(',')
          : part
      )
      .map((part) => part.trim())
      .filter(Boolean)
    return kept.length ? ` (${kept.join('; ')})` : ''
  })

const MIN_CHARS = 60

export type Lead =
  | { about: string }
  | { skipped: 'short' | 'sensitive' | 'other-name' }

const fold = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .toLowerCase()

/**
 * Whether the paragraph opens with the name the article is titled after. One
 * that opens with another name opens with the birth name.
 */
const opensWith = (text: string, title: string): boolean => {
  const head = fold(text.split(/[(（,]| (?:is|was|are|were) /)[0] ?? '')
  const words = title.replace(/ \([^)]*\)$/, '').split(' ')
  return [words[0], words.at(-1)].every((w) => head.includes(fold(w ?? '')))
}

export const leadOf = (intro: string, title: string): Lead => {
  const first = intro.split('\n').find((p) => p.trim()) ?? ''
  const about = withoutBirthName(first.trim())
  if (about.length < MIN_CHARS) return { skipped: 'short' }
  if (namesAnother(about) || !opensWith(about, title))
    return { skipped: 'other-name' }
  if (isSensitive(about)) return { skipped: 'sensitive' }
  return { about }
}
