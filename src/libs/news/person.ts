/** The dates and works of a person who died. */
import { mentionsIn } from './dates.js'
import { withYear } from './years.js'

const AGE =
  /\b(?:[Hh]e|[Ss]he|[Tt]hey) (?:was|were) (\d{2,3})\b|\bat (?:the )?age (?:of )?(\d{2,3})\b/
const TITLE =
  "\\p{Lu}[\\p{L}\\d!?'’:-]*(?: (?:\\p{Lu}|(?:no|ni|wa|ga|to|de|wo|of|the)\\b)[\\p{L}\\d!?'’:-]*){0,8}"
const KNOWN = new RegExp(`\\bknown for (${TITLE})(?:,? and (${TITLE}))?`, 'u')

export const personFacts = (
  sentences: string[],
  { publishedAt }: { publishedAt: Date | null }
): string[] => {
  const facts: string[] = []
  for (const text of sentences.slice(0, 4)) {
    const died = /\b(?:died|passed away)\b/i.exec(text)
    const day = died && mentionsIn(text.slice(died.index), publishedAt)[0]
    const date =
      day?.precision === 'day' ? withYear(day.date, publishedAt, true) : null
    if (date) facts.push(`died|${date}`)
    const age = AGE.exec(text)?.slice(1).find(Boolean)
    if (age) facts.push(`age|${age}`)
    for (const work of KNOWN.exec(text)?.slice(1) ?? [])
      if (work) facts.push(`knownFor|${work}`)
  }
  return [...new Set(facts)]
}
