/** Publisher, imprint, magazine, illustrator and start of a book series. */
import { mentionsIn } from './dates.js'
import { norm } from './titles.js'

const WORD = "\\p{Lu}[\\p{L}\\d&!.'’-]*"
const NAME = `${WORD}(?: ${WORD}){0,4}`
const OTHER_EDITION =
  /\b(manga|anime|novel|television|stage) adaptation\b|\bspin-?off\b/i
const LICENSED = /\blicen[cs]ed?\b|\bin English\b|\bNorth America\b/i

const PUBLISHER = [
  new RegExp(
    `(?:^|\\s)(${NAME}) (?:began |will begin |started )?(?:publish(?:ing|ed|es)|released) (?:the|it)\\b`,
    'u'
  ),
  new RegExp(`\\b[Pp]ublishing company (${NAME}) (?:announced|revealed)`, 'u'),
]
/** The feed may cut the word "imprint". */
const IMPRINT = new RegExp(
  `\\bunder (?:the|its|their) (${NAME}) (?:imprint|impr\\w{0,3}(?:\\.\\.\\.|…))`,
  'u'
)
const MAGAZINE = new RegExp(
  `\\b(?:in|of|by) (?:the )?(?:[Mm]onthly |[Ww]eekly )?(${NAME}(?: "\\p{L}+")?) magazine\\b`,
  'u'
)
const ILLUSTRATOR = new RegExp(
  `\\b(?:with illustrations?|illustrated|illustrations?) by (\\p{Lu}[\\p{L}'’-]*(?: \\p{Lu}[\\p{L}'’-]*){0,2})`,
  'u'
)
const BEGAN =
  /\b(?:(?:originally |first )?(?:began|started) (?:penning|writing|drawing|serializing|publishing)|originally (?:penned|wrote|launched|published))\b/i
const WEBSITE = new RegExp(
  `\\bon the (${NAME}(?: ni ${WORD}| [\\p{Ll}]{2} ${WORD}){0,2}) (?:web ?site|platform|web novel site)\\b`,
  'u'
)

const clean = (name: string | undefined) => {
  const out = name?.replace(/[.,'’-]+$/, '')
  return out && out.length <= 40 ? out : undefined
}

const startIn = (sentence: string) => {
  const at = BEGAN.exec(sentence)?.index
  if (at === undefined) return undefined
  const date = mentionsIn(sentence.slice(at), null)[0]?.date
  return date && /^\d{4}(-\d\d)?/.exec(date)?.[0]
}

interface Of {
  work: string
  medium?: string
  /** The new work, when the headline names another one of its author. */
  name?: string
}

/** Sentences about this edition: after "a manga adaptation" comes another. */
const ownSentences = (sentences: string[], { work, name }: Of) => {
  const out: string[] = []
  const isOther = (text: string) =>
    !!name &&
    name !== work &&
    norm(text).includes(norm(work)) &&
    !norm(text).includes(norm(name))
  for (const text of sentences) {
    if (OTHER_EDITION.test(text)) break
    if (LICENSED.test(text) || isOther(text)) continue
    out.push(text)
  }
  return out
}

export const bookFacts = (sentences: string[], of: Of): string[] => {
  const facts = new Map<string, string>()
  const put = (kind: string, value: string | undefined) => {
    if (value && !facts.has(kind)) facts.set(kind, value)
  }
  for (const text of ownSentences(sentences, of)) {
    for (const form of PUBLISHER) put('publisher', clean(form.exec(text)?.[1]))
    put('imprint', clean(IMPRINT.exec(text)?.[1]))
    put('magazine', clean(MAGAZINE.exec(text)?.[1]))
    if (!/\b(commemorative|celebrat\w+|pictured)\b/i.test(text))
      put('illustrator', clean(ILLUSTRATOR.exec(text)?.[1]))
    const started = startIn(text)
    put('started', started)
    if (started) put('website', clean(WEBSITE.exec(text)?.[1]))
  }
  return [...facts].map(([kind, value]) => `${kind}|${value}`)
}
