import { normalizeTitle } from '../video-providers/spanish-slug-match.js'

export interface MangaTitleCandidate {
  readonly ref: string
  readonly title: string
}

/** Entries that share a series' name but are not the series itself. */
const VARIANT_WORDS =
  /\b(doujin|doujinshi|colou?red|digital|spin ?off|ragnarok|side story|gaiden|anthology|fanbook|fan ?made|novel|artbook|one ?shot|parody)\b/

const foldAccents = (value: string): string =>
  value.normalize('NFD').replace(/[̀-ͯ]/g, '')

const canonical = (raw: string): string => foldAccents(normalizeTitle(raw))

const variantsOf = (title: string): Set<string> =>
  new Set(title.match(new RegExp(VARIANT_WORDS, 'g')) ?? [])

/**
 * Picks the candidate whose normalized title equals the lookup title or one of
 * its synonyms. A wrong series would persist another manga's chapters, so
 * near-matches are rejected: only an exact title qualifies, and doujin,
 * colored, spin-off or "ragnarok"-style entries are skipped unless the lookup
 * itself names that variant.
 */
export const pickMangaMatch = <T extends MangaTitleCandidate>(
  candidates: readonly T[],
  titles: readonly string[]
): T | undefined => {
  const wanted = titles.map(canonical).filter((title) => title !== '')
  if (wanted.length === 0) return undefined
  const allowed = new Set(wanted.flatMap((title) => [...variantsOf(title)]))
  return candidates.find((candidate) => {
    const title = canonical(candidate.title)
    if (!wanted.includes(title)) return false
    return [...variantsOf(title)].every((word) => allowed.has(word))
  })
}
