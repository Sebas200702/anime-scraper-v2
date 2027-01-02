import { parseChapterNumber } from './chapter-number.js'
import { asRecord, asString } from './http.js'

export const REMANGA_API = 'https://api.remanga.org/api/v2'
export const REMANGA_SITE = 'https://remanga.org/'
export const SERIES_DIR = /^[a-z0-9][a-z0-9_-]*$/i
export const CHAPTER_ID = /^\d+$/

export interface RemangaSearchHit {
  readonly ref: string
  readonly title: string
  readonly year?: number | null
}

export interface RemangaChapterEntry {
  readonly ref: string
  readonly number: string
  readonly title?: string
}

/** Emits one candidate per title alias (`main_name`, `secondary_name`, `another_name`). */
export const parseRemangaSearchHits = (body: unknown): RemangaSearchHit[] => {
  const results = asRecord(body)?.results
  if (!Array.isArray(results)) return []
  return results.flatMap((entry) => {
    const row = asRecord(entry)
    const dir = asString(row?.dir)
    if (dir === undefined || !SERIES_DIR.test(dir)) return []
    const year =
      typeof row?.issue_year === 'number' && Number.isInteger(row.issue_year)
        ? row.issue_year
        : null
    const rawNames = [
      asString(row?.main_name),
      asString(row?.secondary_name),
      asString(row?.another_name),
    ].filter((value): value is string => value !== undefined)
    const seen = new Set<string>()
    return rawNames.flatMap((title) => {
      if (seen.has(title)) return []
      seen.add(title)
      return [{ ref: dir, title, ...(year !== null ? { year } : {}) }]
    })
  })
}

export const parseRemangaBranchId = (body: unknown): number | undefined => {
  const branches = asRecord(body)?.branches
  if (!Array.isArray(branches) || branches.length === 0) return undefined
  let bestId: number | undefined
  let bestCount = -1
  for (const entry of branches) {
    const row = asRecord(entry)
    const id = row?.id
    const count =
      typeof row?.count_chapters === 'number' ? row.count_chapters : 0
    if (typeof id === 'number' && Number.isInteger(id) && count > bestCount) {
      bestId = id
      bestCount = count
    }
  }
  return bestId
}

export const parseRemangaChapters = (body: unknown): RemangaChapterEntry[] => {
  const results = asRecord(body)?.results
  if (!Array.isArray(results)) return []
  const seen = new Set<string>()
  const entries: RemangaChapterEntry[] = []
  for (const entry of results) {
    const row = asRecord(entry)
    if (row?.is_paid === true) continue
    const id =
      typeof row?.id === 'number' && Number.isInteger(row.id)
        ? String(row.id)
        : asString(row?.id)
    const rawNum =
      asString(row?.chapter) ??
      (typeof row?.chapter === 'number' ? String(row.chapter) : undefined)
    const number =
      rawNum === undefined ? undefined : parseChapterNumber(rawNum)
    if (
      id === undefined ||
      !CHAPTER_ID.test(id) ||
      number === undefined ||
      seen.has(number)
    ) {
      continue
    }
    const title = asString(row?.name)
    seen.add(number)
    entries.push({
      ref: id,
      number,
      ...(title !== undefined && title.trim() !== '' ? { title } : {}),
    })
  }
  return entries
}

/** `pages` is an array of page-groups (`[[{ link }]]`); flatten in order. */
export const parseRemangaPages = (body: unknown): string[] => {
  const rawPages = asRecord(body)?.pages
  if (!Array.isArray(rawPages)) return []
  const urls: string[] = []
  for (const slot of rawPages) {
    const group = Array.isArray(slot) ? slot : [slot]
    for (const item of group) {
      const link = asString(asRecord(item)?.link)
      if (link !== undefined && /^https?:\/\//i.test(link)) {
        urls.push(link)
      }
    }
  }
  return urls
}
