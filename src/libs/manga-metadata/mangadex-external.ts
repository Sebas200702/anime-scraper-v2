import { chapterNumbersOf } from './chapter-label.js'
import { asArray, asRecord, asText } from './json.js'
import { MANGADEX_BASE, withRatings } from './mangadex-query.js'
import type { GetJson } from './types.js'

const LIMIT = 500
const MAX_PAGES = 20

const isDecimal = (number: string) => number.includes('.')

/** Every decimal chapter of an `/aggregate` body with the ids behind it. */
const decimalChapters = (body: unknown): Map<string, string[]> => {
  const found = new Map<string, string[]>()
  for (const volume of Object.values(asRecord(asRecord(body)?.volumes) ?? {})) {
    for (const raw of Object.values(
      asRecord(asRecord(volume)?.chapters) ?? {}
    )) {
      const entry = asRecord(raw)
      const ids = [entry?.id, ...asArray(entry?.others)].flatMap(
        (id) => asText(id) ?? []
      )
      for (const number of chapterNumbersOf(entry?.chapter).filter(isDecimal))
        found.set(number, [...(found.get(number) ?? []), ...ids])
    }
  }
  return found
}

/** Ids of the chapters that are only a link to another site, any language. */
const fetchExternalIds = async (
  getJson: GetJson,
  id: string
): Promise<Set<string>> => {
  const ids = new Set<string>()
  for (let page = 0; page < MAX_PAGES; page++) {
    const query = withRatings({
      limit: String(LIMIT),
      offset: String(page * LIMIT),
      // Despite its name, `1` returns external chapters and nothing else.
      includeExternalUrl: '1',
    })
    const body = asRecord(
      await getJson(`${MANGADEX_BASE}/manga/${id}/feed?${query}`)
    )
    for (const raw of asArray(body?.data)) {
      const chapterId = asText(asRecord(raw)?.id)
      if (chapterId) ids.add(chapterId)
    }
    const total = typeof body?.total === 'number' ? body.total : 0
    if ((page + 1) * LIMIT >= total) break
  }
  return ids
}

/**
 * Decimal chapters that exist only as links to paid sites. Stores such as
 * Manga UP! sell each chapter in parts (`1.1`, `1.2`, `1.3`), which are not
 * chapters of the work. Whole numbers are kept: those chapters are real.
 */
export const fetchExternalOnlyDecimals = async (
  getJson: GetJson,
  id: string,
  aggregate: unknown
): Promise<string[]> => {
  const decimals = decimalChapters(aggregate)
  if (decimals.size === 0) return []
  const external = await fetchExternalIds(getJson, id)
  return [...decimals]
    .filter(([, ids]) => ids.length > 0 && ids.every((i) => external.has(i)))
    .map(([number]) => number)
}
