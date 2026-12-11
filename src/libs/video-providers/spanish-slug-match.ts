/**
 * Title matching shared by the Spanish-language video providers.
 *
 * @remarks
 * Wrong hits are worse than misses: a provider that resolves the wrong series
 * persists another show's streams. `pickSeries` therefore only answers when
 * exactly one candidate qualifies, and rejects other seasons and
 * OVA / special / movie entries unless the lookup itself is one.
 */

export interface SlugCandidate {
  readonly slug: string
  readonly title: string
  readonly year?: number | null
}

export interface SlugLookup {
  readonly title?: string
  readonly synonyms?: readonly string[]
  readonly year?: number | null
}

const MAX_YEAR_DIFFERENCE = 1

export const decodeHtmlEntities = (text: string): string =>
  text
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")

/** Strips tags and entities, lowercases and collapses punctuation to spaces. */
export const normalizeTitle = (raw: string): string =>
  decodeHtmlEntities(raw.replace(/<[^>]+>/g, ' '))
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const foldAccents = (value: string): string =>
  value.normalize('NFD').replace(/[̀-ͯ]/g, '')

const SPECIAL_WORDS =
  /\b(ova|oav|ona|special|specials|especial|especiales|movie|pelicula|film|gekijouban|tokubetsu)\b/

const ORDINAL_WORDS: Readonly<Record<string, number>> = {
  second: 2,
  third: 3,
  fourth: 4,
  segunda: 2,
  tercera: 3,
  cuarta: 4,
}

const ROMAN_NUMERALS: Readonly<Record<string, number>> = {
  ii: 2,
  iii: 3,
  iv: 4,
  v: 5,
  vi: 6,
  vii: 7,
  viii: 8,
  ix: 9,
}

interface SeasonSplit {
  readonly season: number
  readonly rest: string
}

/** Season number (1 when absent) and the title with that marker removed. */
const splitSeason = (folded: string): SeasonSplit => {
  const strip = (match: RegExpExecArray): string =>
    `${folded.slice(0, match.index)} ${folded.slice(match.index + match[0].length)}`
      .replace(/\s+/g, ' ')
      .trim()

  const ordinalSeason = /\b(\d+)(?:st|nd|rd|th)\s+(?:season|temporada)\b/.exec(
    folded
  )
  if (ordinalSeason) {
    return { season: Number(ordinalSeason[1]), rest: strip(ordinalSeason) }
  }
  const namedSeason = /\b(?:season|temporada|part|parte|cour)\s+(\d+)\b/.exec(
    folded
  )
  if (namedSeason) {
    return { season: Number(namedSeason[1]), rest: strip(namedSeason) }
  }
  const wordSeason =
    /\b(second|third|fourth|segunda|tercera|cuarta)\s+(?:season|temporada)\b/.exec(
      folded
    )
  if (wordSeason) {
    return {
      season: ORDINAL_WORDS[wordSeason[1] ?? ''] ?? 1,
      rest: strip(wordSeason),
    }
  }
  const bareOrdinal = /\b(\d+)(?:st|nd|rd|th)\b/.exec(folded)
  if (bareOrdinal) {
    return { season: Number(bareOrdinal[1]), rest: strip(bareOrdinal) }
  }
  // A trailing numeral only counts as a season when other words precede it.
  const trailing = /(?<=\S\s)(ii|iii|iv|v|vi|vii|viii|ix|[2-9])$/.exec(folded)
  if (trailing) {
    const marker = trailing[1] ?? ''
    const season = ROMAN_NUMERALS[marker] ?? Number(marker)
    return { season, rest: strip(trailing) }
  }
  return { season: 1, rest: folded }
}

interface TitleKey {
  readonly exact: string
  readonly words: string
  readonly season: number
  readonly isSpecial: boolean
}

const buildKey = (raw: string): TitleKey => {
  const folded = foldAccents(normalizeTitle(raw))
  const { season, rest } = splitSeason(folded)
  // "Movie", "la Película" and "Gekijouban" are one concept across sites.
  const canonical = rest
    .replace(/\b(?:la|the)\s+(?:pelicula|movie)\b/g, 'pelicula')
    .replace(/\b(?:movie|film|gekijouban)\b/g, 'pelicula')
  return {
    exact: folded,
    words: canonical.split(' ').filter(Boolean).sort().join(' '),
    season,
    isSpecial: SPECIAL_WORDS.test(folded),
  }
}

const lookupTitles = (lookup: SlugLookup): string[] =>
  [lookup.title, ...(lookup.synonyms ?? [])]
    .map((value) => value?.trim() ?? '')
    .filter((value) => value.length > 0)

const isCompatible = (candidate: TitleKey, lookups: readonly TitleKey[]) =>
  lookups.some(
    (key) =>
      candidate.season === key.season && (!candidate.isSpecial || key.isSpecial)
  )

/** One slug, a year tiebreak, or `null` when still ambiguous. */
const resolveHits = (
  hits: readonly SlugCandidate[],
  year: number | null | undefined
): string | null => {
  const slugs = new Set(hits.map((hit) => hit.slug))
  if (slugs.size === 1) return hits[0]?.slug ?? null
  if (slugs.size === 0 || year == null) return null
  const byYear = new Set(
    hits
      .filter(
        (hit) =>
          hit.year != null && Math.abs(hit.year - year) <= MAX_YEAR_DIFFERENCE
      )
      .map((hit) => hit.slug)
  )
  return byYear.size === 1 ? ([...byYear][0] ?? null) : null
}

/**
 * Picks the candidate that is the looked-up series, or `null`.
 *
 * Exact normalized title or synonym first, then the word-set match (word order
 * and accents ignored). Both stages enforce the season and special guards.
 */
export const pickSeries = (
  candidates: readonly SlugCandidate[],
  lookup: SlugLookup
): string | null => {
  const lookups = lookupTitles(lookup).map(buildKey)
  if (lookups.length === 0) return null

  const keyed = candidates
    .map((candidate) => ({ candidate, key: buildKey(candidate.title) }))
    .filter(({ key }) => key.exact.length > 0 && isCompatible(key, lookups))

  const exactHits = keyed.filter(({ key }) =>
    lookups.some((lookupKey) => lookupKey.exact === key.exact)
  )
  if (exactHits.length > 0) {
    return resolveHits(
      exactHits.map(({ candidate }) => candidate),
      lookup.year
    )
  }

  const wordHits = keyed.filter(({ key }) =>
    lookups.some(
      (lookupKey) =>
        lookupKey.words.length > 0 &&
        lookupKey.words === key.words &&
        lookupKey.season === key.season
    )
  )
  return resolveHits(
    wordHits.map(({ candidate }) => candidate),
    lookup.year
  )
}
