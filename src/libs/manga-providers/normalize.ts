import { canonicalizeLanguage } from '../languages/canonical.js'
import { parseChapterNumber } from './chapter-number.js'
import {
  MANGA_PROVIDER_CHAIN,
  PRIORITY_STEP,
  UNRANKED_PRIORITY,
} from './constants.js'
import type {
  NormalizedMangaChapter,
  NormalizedMangaSource,
  RawMangaChapter,
} from './types.js'

export const providerPriority = (
  providerId: string,
  language: string
): number => {
  const index = (MANGA_PROVIDER_CHAIN[language] ?? []).indexOf(providerId)
  return index === -1 ? UNRANKED_PRIORITY : index * PRIORITY_STEP
}

interface Candidate {
  readonly raw: RawMangaChapter
  readonly language: string
  readonly number: string
}

const toCandidate = (raw: RawMangaChapter): Candidate | undefined => {
  if (raw.external === true || raw.ref.trim() === '') return undefined
  const language = canonicalizeLanguage(raw.language)?.code
  const number = parseChapterNumber(raw.number)
  if (language === undefined || number === undefined) return undefined
  return { raw, language, number }
}

/** Hosted chapters with more pages win; the first reported wins ties. */
const isBetter = (next: Candidate, current: Candidate): boolean =>
  (next.raw.pageCount ?? 0) > (current.raw.pageCount ?? 0)

/**
 * Folds every provider's chapters into one entry per `(language, number)`.
 *
 * @remarks
 * Chapters that cannot be numbered, have no language, or only exist as
 * external links are dropped. Each provider contributes at most one source
 * per chapter (the hosted one with the most pages).
 */
export const normalizeChapters = (
  results: readonly {
    readonly provider: string
    readonly chapters: readonly RawMangaChapter[]
  }[],
  allowedLanguages?: ReadonlySet<string>
): NormalizedMangaChapter[] => {
  const byChapter = new Map<
    string,
    {
      language: string
      number: string
      sources: Map<string, Candidate>
    }
  >()

  for (const { provider, chapters } of results) {
    for (const raw of chapters) {
      const candidate = toCandidate(raw)
      if (candidate === undefined) continue
      const { language, number } = candidate
      if (allowedLanguages && !allowedLanguages.has(language)) continue
      const key = `${language}\0${number}`
      const entry = byChapter.get(key) ?? {
        language,
        number,
        sources: new Map<string, Candidate>(),
      }
      const current = entry.sources.get(provider)
      if (current === undefined || isBetter(candidate, current)) {
        entry.sources.set(provider, candidate)
      }
      byChapter.set(key, entry)
    }
  }

  return [...byChapter.values()].map(({ language, number, sources }) => {
    const ranked = [...sources.entries()]
      .map(([provider, candidate]) => ({
        provider,
        candidate,
        priority: providerPriority(provider, language),
      }))
      .sort((a, b) => a.priority - b.priority)
    const normalized: NormalizedMangaSource[] = ranked.map(
      ({ provider, candidate, priority }) => ({
        provider,
        ref: candidate.raw.ref,
        pageCount: candidate.raw.pageCount ?? null,
        groupName: candidate.raw.groupName?.trim() || null,
        priority,
      })
    )
    const title =
      ranked.find(({ candidate }) => candidate.raw.title?.trim())?.candidate.raw
        .title ?? null
    return {
      language,
      number,
      title: title?.trim() ?? null,
      sources: normalized,
    }
  })
}
