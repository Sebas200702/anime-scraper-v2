import { isPlaceholderTitle } from '../mal/episodeList.js'

export interface AnidbEpisodeTitle {
  number: number
  title: string
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
}

const decodeXml = (text: string): string =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body.startsWith('#x'))
      return String.fromCodePoint(Number.parseInt(body.slice(2), 16))
    if (body.startsWith('#')) return String.fromCodePoint(Number(body.slice(1)))
    return ENTITIES[body.toLowerCase()] ?? whole
  })

const GENERIC_EPISODE = /^episode\s+\d+$/i

/** Title preference: English unless generic ("Episode N"), then x-jat. */
const pickTitle = (titles: Map<string, string>): string | undefined => {
  const english = titles.get('en')
  if (english && !isPlaceholderTitle(english) && !GENERIC_EPISODE.test(english))
    return english
  const romaji = titles.get('x-jat')
  if (romaji && !isPlaceholderTitle(romaji) && !GENERIC_EPISODE.test(romaji))
    return romaji
  return undefined
}

/** True when AniDB answered with an `<error>` element. */
export const readAnidbError = (xml: string): string | undefined => {
  const match = /<error[^>]*>([\s\S]*?)<\/error>/i.exec(xml)
  return match ? decodeXml(match[1]!.trim()) : undefined
}

/**
 * Regular-episode titles (`epno type="1"`, numeric) from an AniDB anime
 * response. Specials/credits/trailers (types 2-6) are ignored; the first entry
 * per number wins.
 */
export const parseAnidbEpisodes = (xml: string): AnidbEpisodeTitle[] => {
  const result = new Map<number, string>()
  for (const block of xml.match(/<episode\b[\s\S]*?<\/episode>/g) ?? []) {
    const epno = /<epno\b[^>]*\btype="1"[^>]*>\s*(\d+)\s*<\/epno>/.exec(block)
    if (!epno) continue
    const number = Number(epno[1])
    if (number < 1 || result.has(number)) continue
    const titles = new Map<string, string>()
    for (const t of block.matchAll(
      /<title\b[^>]*\bxml:lang="([^"]+)"[^>]*>([\s\S]*?)<\/title>/g
    )) {
      if (!titles.has(t[1]!)) titles.set(t[1]!, decodeXml(t[2]!.trim()))
    }
    const title = pickTitle(titles)
    if (title) result.set(number, title)
  }
  return [...result].map(([number, title]) => ({ number, title }))
}
