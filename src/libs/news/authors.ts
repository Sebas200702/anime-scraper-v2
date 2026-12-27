/** Who created the work: a person named beside its title. */
import { COMPANY, OUTLET } from './details.js'

const WORD = "\\p{Lu}[\\p{L}'’.-]*?"
const PERSON = `${WORD}(?: ${WORD}){0,3}`
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** "Kotobukiya's Foo plastic model series": whoever makes it wrote nothing. */
const PRODUCT = ' (?:[\\p{L}-]+ ){0,3}(?:models?|figures?|toys?|games?)\\b'

interface Of {
  work: string
  name?: string
}

const formsFor = ({ work, name }: Of) => {
  const title = [work, name].flatMap((t) => (t ? [escape(t)] : [])).join('|')
  return [
    // "Yuu Shimizu and Makoto Aogiri's Foo", "Foo" being the work.
    new RegExp(
      `(?:^|\\s)(${PERSON})(?: and (${PERSON}))?['’]s (?:new )?(?:${title})(?!${PRODUCT})`,
      'u'
    ),
    new RegExp(
      `\\b(?:manga |light novel |novel )?author (${PERSON})(?: and (${PERSON}))? (?:announced|revealed|confirmed)\\b`,
      'u'
    ),
    new RegExp(
      `(?:^|\\s)(${PERSON}), (?:the )?(?:author|creator) of (?:the )?(?:${title})`,
      'u'
    ),
    new RegExp(
      `^(${PERSON}) (?:originally )?(?:began|started) (?:penning|writing|drawing)\\b`,
      'u'
    ),
    // "adapting Yuu Tanaka's action fantasy light novel".
    new RegExp(
      `\\badapt(?:s|ing|ation of) (${PERSON})(?: and (${PERSON}))?['’]s (?:[\\p{Ll}-]+ ){0,4}(?:light novel|manga|novel|webtoon)\\b`,
      'u'
    ),
    new RegExp(
      `\\boriginal creator (${PERSON})(?=[.,]|$| and | is | will )`,
      'u'
    ),
  ]
}

export const isPerson = (name: string) =>
  name.length >= 2 &&
  name.length <= 40 &&
  !COMPANY.test(name) &&
  !OUTLET.test(name) &&
  !/^(The|This|Its|Manga|Author|Anime|Monthly|Weekly)\b/.test(name)

export const authorsIn = (sentences: string[], of: Of): string[] => {
  const forms = formsFor(of)
  for (const sentence of sentences)
    for (const form of forms) {
      const hit = form.exec(sentence)
      const names = hit?.slice(1).filter((name): name is string => !!name)
      if (names?.length && names.every(isPerson)) return names
    }
  return []
}
