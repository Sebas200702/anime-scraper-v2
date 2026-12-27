/** What the headline says the news is to the work: never deduced. */
import type { NewsEvent } from '../../types/news.js'
import { lastVolumeIn } from './endings.js'

const RELATIONS: [string, RegExp][] = [
  ['spin-off', /\bspin-?offs?\b/i],
  ['prequel', /\b(prequel|precuela)\b/i],
  ['remake', /\bremake\b/i],
  ['sequel', /\b(sequel|secuela)\b/i],
]
const ORDINALS: Record<string, string> = {
  second: '2',
  third: '3',
  fourth: '4',
}
const MEDIA =
  /\b(light novel|manga|novel|webtoon|magazine|anime|film|movie|series)\b/i
const PART =
  /\b(part|cour|volume|episode) (\d{1,3})\b|\b(\d{1,3})(?:st|nd|rd|th) (part|cour|volume|episode)\b/i

/** Events told of the work itself, whose medium is the word beside it. */
const OF_WORK: NewsEvent[] = ['ending', 'delay', 'license']

export const relationOf = (title: string, work: string, event: NewsEvent) => {
  const at = title.indexOf(work)
  const [before, after] = [title.slice(0, at), title.slice(at + work.length)]
  const installment =
    /\b(second|third|fourth|[2-9](?=nd|rd|th))(?:nd|rd|th)? (?:installment|tv anime)\b/i.exec(
      after
    )?.[1]
  const relation = installment
    ? `installment ${ORDINALS[installment.toLowerCase()] ?? installment}`
    : RELATIONS.find(([, form]) => form.test(after))?.[0]
  const medium = OF_WORK.includes(event)
    ? (/^['’"”]?s? *(?:\w+ )?/.exec(after) &&
        MEDIA.exec(after.slice(0, 25))?.[1]) ||
      MEDIA.exec(before.slice(-14))?.[1]
    : event === 'new-manga'
      ? (/\b(light novel|manga|novel)\b/i.exec(after)?.[1] ??
        /\b(light novel|manga|novel)\b/i.exec(before)?.[1])
      : // "Foo Movie 30 Teaser": the news is of a film, not of the series.
        !relation && /^ (?:movie|film)\b(?!['’])/i.test(after)
        ? 'film'
        : undefined
  // "Concludes with 8th Volume": the series ends, not the volume.
  const isLast = event === 'ending' && lastVolumeIn(title) !== undefined
  const part = isLast ? null : PART.exec(after)
  return {
    ...(relation ? { eventRelation: relation } : {}),
    ...(medium ? { eventMedium: medium.toLowerCase() } : {}),
    ...(part
      ? {
          eventPart: `${(part[1] ?? part[4])!.toLowerCase()} ${Number(part[2] ?? part[3])}`,
        }
      : {}),
  }
}

/** A launch names its work: `New Manga "Bar"`, "Launches Bar Manga". */
export const launchedName = (title: string, work: string) => {
  const isQuoted = /['‘"“]/.test(title[title.indexOf(work) - 1] ?? '')
  const isGeneric = /\bnew\b/i.test(title.slice(0, title.indexOf(work)))
  const isLaunch = /\b(launch(es)?|begins?|starts?)\b/i.test(title)
  return isLaunch && (isQuoted || !isGeneric) ? work : undefined
}
