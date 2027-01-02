import { normalizeTitle } from '../video-providers/spanish-slug-match.js'

export interface MangaTitleCandidate {
  readonly ref: string
  readonly title: string
  readonly year?: number | null
}

export interface PickMangaMatchOptions {
  readonly year?: number | null
  readonly type?: string | null
}

export interface SelectSearchTitlesOptions {
  readonly max: number
  readonly latinOnly?: boolean
}

const MAX_YEAR_DIFF = 2
const LATIN_SCRIPT = /\p{Script=Latin}/u

/** Entries that share a series' name but are not the series itself. */
const VARIANT_WORDS =
  /\b(doujin|doujinshi|colou?red|digital|spin ?off|ragnarok|side story|gaiden|anthology|fanbook|fan ?made|novel|novela|artbook|one ?shot|parody)\b/

/**
 * Harmless format/edition suffixes websites append to series titles.
 * Only stripped when the bracket contents do NOT contain any `VARIANT_WORDS`,
 * so `(Official Colored)` remains rejected unless the lookup asks for it.
 */
const NOISE_SUFFIX_TAG =
  /\s*(?:\((official|manga|manhwa|manhua|webtoon|uncensored)\)|\[(official|manga|manhwa|manhua|webtoon|uncensored)\])\s*/gi

const NOVEL_SUFFIX_TAG =
  /\s*(?:\((?:light\s+novel|web\s+novel|novela\s+ligera|novel|novela|ln|wn|новелла)\)|\[(?:light\s+novel|web\s+novel|novela\s+ligera|novel|novela|ln|wn|новелла)\])\s*/gi

const TRAILING_NOVEL_SUFFIX =
  /\s*(?:[-–:|]\s*)?(?:novela\s+ligera(?:\s+en\s+espa[nñ]ol)?|novela\s+web|light\s+novel|web\s+novel)\s*$/i

const foldAccents = (value: string): string =>
  value.normalize('NFD').replace(/[̀-ͯ]/g, '')

const normalizeSymbols = (raw: string): string => raw.replace(/×/g, 'x')

const canonical = (raw: string): string =>
  foldAccents(normalizeTitle(normalizeSymbols(raw)))

const canonicalNoApostrophe = (raw: string): string =>
  foldAccents(normalizeTitle(normalizeSymbols(raw).replace(/['’ʼ]/g, '')))

const stripNoiseTags = (raw: string, includeNovelSuffix = false): string => {
  const cleaned = includeNovelSuffix
    ? raw.replace(NOVEL_SUFFIX_TAG, ' ').replace(TRAILING_NOVEL_SUFFIX, ' ')
    : raw
  return cleaned.replace(NOISE_SUFFIX_TAG, ' ').replace(/\s+/g, ' ').trim()
}

const variantsOf = (title: string): Set<string> =>
  new Set(title.match(new RegExp(VARIANT_WORDS, 'g')) ?? [])

const dedupeByRef = <T extends MangaTitleCandidate>(
  matches: readonly T[]
): T[] => {
  const seen = new Set<string>()
  const unique: T[] = []
  for (const candidate of matches) {
    if (seen.has(candidate.ref)) continue
    seen.add(candidate.ref)
    unique.push(candidate)
  }
  return unique
}

const resolveAmbiguity = <T extends MangaTitleCandidate>(
  exactMatches: readonly T[],
  relaxedMatches: readonly T[],
  year?: number | null,
  type?: string | null
): T | undefined => {
  const exact = dedupeByRef(exactMatches)
  const pool = exact.length > 0 ? exact : dedupeByRef(relaxedMatches)
  if (pool.length === 0) return undefined

  if (pool.length === 1) {
    const only = pool[0]
    if (
      only !== undefined &&
      year != null &&
      only.year != null &&
      Math.abs(only.year - year) > MAX_YEAR_DIFF
    ) {
      return undefined
    }
    return only
  }

  if (year != null) {
    const byYear = pool.filter(
      (candidate) =>
        candidate.year != null && Math.abs(candidate.year - year) <= MAX_YEAR_DIFF
    )
    if (byYear.length === 1) return byYear[0]
  }

  if (type?.trim().toLowerCase() === 'light_novel') {
    const lnOnly = pool.filter((candidate) =>
      /(?:\((?:ln|light\s+novel|novela\s+ligera)\)|\[(?:ln|light\s+novel|novela\s+ligera)\])/i.test(
        candidate.title
      )
    )
    if (lnOnly.length === 1) return lnOnly[0]
  }

  return undefined
}

/**
 * Picks the candidate whose normalized title equals the lookup title or one of
 * its synonyms. A wrong series would persist another manga's chapters, so
 * near-matches and ambiguous collisions are rejected: only an exact title
 * (or harmless `(Official)` / `[Manga]` suffix) qualifies, and doujin,
 * colored, spin-off or "ragnarok"-style entries are skipped unless the lookup
 * itself names that variant.
 */
export const pickMangaMatch = <T extends MangaTitleCandidate>(
  candidates: readonly T[],
  titles: readonly string[],
  options: PickMangaMatchOptions = {}
): T | undefined => {
  const wantedExact = new Set<string>()
  const wantedCompact = new Set<string>()
  const wantedStripped = new Set<string>()
  const allowedVariants = new Set<string>()
  const normalizedType = options.type?.trim().toLowerCase()
  const isNovelLookup =
    normalizedType === 'novel' || normalizedType === 'light_novel'
  if (normalizedType === 'one_shot' || normalizedType === 'oneshot') {
    allowedVariants.add('one shot')
    allowedVariants.add('oneshot')
  } else if (normalizedType === 'doujinshi') {
    allowedVariants.add('doujin')
    allowedVariants.add('doujinshi')
  } else if (isNovelLookup) {
    allowedVariants.add('novel')
    allowedVariants.add('light novel')
    allowedVariants.add('novela')
    allowedVariants.add('novela ligera')
    allowedVariants.add('ln')
    allowedVariants.add('wn')
    allowedVariants.add('новелла')
  }

  for (const raw of titles) {
    const exact = canonical(raw)
    if (exact === '') continue
    wantedExact.add(exact)
    wantedCompact.add(canonicalNoApostrophe(raw))
    const stripped = canonical(stripNoiseTags(raw, isNovelLookup))
    if (stripped !== '') wantedStripped.add(stripped)
    for (const word of variantsOf(exact)) allowedVariants.add(word)
  }

  if (wantedExact.size === 0) return undefined

  const exactMatches: T[] = []
  const relaxedMatches: T[] = []

  for (const candidate of candidates) {
    const title = canonical(candidate.title)
    if (title === '') continue
    const candidateVariants = variantsOf(title)
    if (![...candidateVariants].every((word) => allowedVariants.has(word))) {
      continue
    }

    const compact = canonicalNoApostrophe(candidate.title)
    if (wantedExact.has(title) || wantedCompact.has(compact)) {
      exactMatches.push(candidate)
      continue
    }

    const stripped = canonical(stripNoiseTags(candidate.title, isNovelLookup))
    if (stripped !== '' && wantedStripped.has(stripped)) {
      relaxedMatches.push(candidate)
    }
  }

  return resolveAmbiguity(
    exactMatches,
    relaxedMatches,
    options.year,
    options.type
  )
}

/**
 * Deduplicates lookup titles for provider search calls. When `latinOnly` is
 * true, Latin-script titles come first so kanji/kana titles don't waste search
 * slots on Western sites; falls back to non-Latin titles only if none exist.
 */
export const selectSearchTitles = (
  titles: readonly string[],
  options: SelectSearchTitlesOptions
): string[] => {
  if (options.max <= 0) return []
  const seen = new Set<string>()
  const latin: string[] = []
  const other: string[] = []

  for (const raw of titles) {
    const trimmed = raw.trim()
    if (trimmed === '') continue
    const key = canonical(trimmed) || trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    if (LATIN_SCRIPT.test(trimmed)) latin.push(trimmed)
    else other.push(trimmed)
  }

  const ordered =
    options.latinOnly === true
      ? latin.length > 0
        ? latin
        : other
      : [...latin, ...other]

  const fallbacks: string[] = []
  for (const title of ordered) {
    const prefix = title.split(/\s*[:：]\s*|\s+[—–-]\s+|\s*[〜~]\s*/)[0]?.trim()
    if (prefix === undefined || prefix.length < 4 || prefix === title) continue
    const key = canonical(prefix) || prefix.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    fallbacks.push(prefix)
  }

  return [...ordered, ...fallbacks].slice(0, options.max)
}
