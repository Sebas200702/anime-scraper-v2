import { asArray, asRecord, asText } from './json.js'
import { mangaUpdatesIdFromSlug } from './mangabaka.js'
import { MANGADEX_BASE } from './mangadex.js'
import type { GetJson } from './types.js'

const MAX_SEARCH_TITLES = 2
const CONTENT_RATINGS = ['safe', 'suggestive', 'erotica', 'pornographic']

/** A MangaDex series and the crosswalk its `links` carry. */
export interface MangaDexSeries {
  readonly id: string
  /** From `links.mu` (the base-36 MangaUpdates slug). */
  readonly mangaupdatesId?: number
}

const toSeries = (entry: unknown): MangaDexSeries | undefined => {
  const record = asRecord(entry)
  const id = asText(record?.id)
  if (!id) return undefined
  const links = asRecord(asRecord(record?.attributes)?.links)
  const mangaupdatesId = mangaUpdatesIdFromSlug(links?.mu)
  return { id, ...(mangaupdatesId ? { mangaupdatesId } : {}) }
}

/** The search hit whose `links.mal` is exactly this MAL id. */
export const pickLinkedSeries = (
  body: unknown,
  malId: number
): MangaDexSeries | undefined =>
  toSeries(
    asArray(asRecord(body)?.data).find(
      (entry) =>
        asRecord(asRecord(asRecord(entry)?.attributes)?.links)?.mal ===
        String(malId)
    )
  )

/** Searches by title and accepts only an exact MAL link (never a fuzzy match). */
export const findMangaDexSeries = async (
  getJson: GetJson,
  malId: number,
  titles: readonly string[]
): Promise<MangaDexSeries | undefined> => {
  for (const title of titles.slice(0, MAX_SEARCH_TITLES)) {
    const query = new URLSearchParams({ title, limit: '10' })
    for (const rating of CONTENT_RATINGS)
      query.append('contentRating[]', rating)
    const hit = pickLinkedSeries(
      await getJson(`${MANGADEX_BASE}/manga?${query}`),
      malId
    )
    if (hit) return hit
  }
  return undefined
}

/** A known series, re-read for its links (MangaUpdates id). */
export const fetchMangaDexSeries = async (
  getJson: GetJson,
  id: string
): Promise<MangaDexSeries | undefined> =>
  toSeries(asRecord(await getJson(`${MANGADEX_BASE}/manga/${id}`))?.data)
