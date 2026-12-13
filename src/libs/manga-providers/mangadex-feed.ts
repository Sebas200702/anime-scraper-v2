import { asRecord } from './http.js'
import type { MangaDexClient } from './mangadex-client.js'
import { toRawChapter } from './mangadex-parsers.js'
import type { RawMangaChapter } from './types.js'

const FEED_PAGE_SIZE = 100
const FEED_CONCURRENCY = 4
const MAX_FEED_PAGES = 40

interface FeedPage {
  readonly total: number
  readonly rows: RawMangaChapter[]
}

const feedPage = async (
  client: MangaDexClient,
  mangaId: string,
  natives: readonly string[],
  offset: number
): Promise<FeedPage> => {
  const query = new URLSearchParams({
    limit: String(FEED_PAGE_SIZE),
    offset: String(offset),
    includeExternalUrl: '0',
    includeEmptyPages: '0',
  })
  for (const language of natives) query.append('translatedLanguage[]', language)
  query.append('includes[]', 'scanlation_group')
  query.append('order[chapter]', 'asc')
  const body = asRecord(await client.get(`/manga/${mangaId}/feed?${query}`))
  const total = typeof body?.total === 'number' ? body.total : 0
  const entries = Array.isArray(body?.data) ? body.data : []
  return { total, rows: entries.flatMap((entry) => toRawChapter(entry)) }
}

/** Hosted chapters for the given MangaDex languages, paged with bounded concurrency. */
export const fetchMangaDexFeed = async (
  client: MangaDexClient,
  mangaId: string,
  natives: readonly string[]
): Promise<RawMangaChapter[]> => {
  const first = await feedPage(client, mangaId, natives, 0)
  const pages = Math.min(
    Math.ceil(first.total / FEED_PAGE_SIZE),
    MAX_FEED_PAGES
  )
  const rows = [...first.rows]
  const offsets = Array.from(
    { length: Math.max(pages - 1, 0) },
    (_, index) => (index + 1) * FEED_PAGE_SIZE
  )
  for (let i = 0; i < offsets.length; i += FEED_CONCURRENCY) {
    const batch = await Promise.all(
      offsets
        .slice(i, i + FEED_CONCURRENCY)
        .map((offset) => feedPage(client, mangaId, natives, offset))
    )
    for (const result of batch) rows.push(...result.rows)
  }
  return rows
}
