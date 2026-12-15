import { chapterNumbersOf } from './chapter-label.js'
import { asArray, asDay, asRecord, asText, asVolume } from './json.js'
import type { ChapterFact, GetJson } from './types.js'

export const MANGADEX_BASE = 'https://api.mangadex.org'
const FEED_LIMIT = 500
/** 20 × 500 en/ja rows covers every series; the aggregate fills numbers. */
const MAX_FEED_PAGES = 20
const MAX_SEARCH_TITLES = 2
const CONTENT_RATINGS = ['safe', 'suggestive', 'erotica', 'pornographic']
/** Title languages: `en` → `title`, `ja` → `titleNative`. */
const TITLE_LANGUAGES = ['en', 'ja']

const ratings = (query: URLSearchParams) => {
  for (const rating of CONTENT_RATINGS) query.append('contentRating[]', rating)
  return query
}

/** The MangaDex series whose `links.mal` is exactly this MAL id. */
export const pickLinkedSeries = (
  body: unknown,
  malId: number
): string | undefined =>
  asArray(asRecord(body)?.data)
    .map(asRecord)
    .find(
      (entry) =>
        asRecord(asRecord(entry?.attributes)?.links)?.mal === String(malId)
    )?.id as string | undefined

export const findMangaDexId = async (
  getJson: GetJson,
  malId: number,
  titles: readonly string[]
): Promise<string | undefined> => {
  for (const title of titles.slice(0, MAX_SEARCH_TITLES)) {
    const query = ratings(new URLSearchParams({ title, limit: '10' }))
    const id = pickLinkedSeries(
      await getJson(`${MANGADEX_BASE}/manga?${query}`),
      malId
    )
    if (id) return id
  }
  return undefined
}

/** `/manga/{id}/aggregate`: every numbered chapter of every language + volume. */
export const parseAggregate = (body: unknown): ChapterFact[] => {
  const volumes = asRecord(asRecord(body)?.volumes) ?? {}
  return Object.values(volumes).flatMap((raw) => {
    const entry = asRecord(raw)
    const volume = asVolume(entry?.volume)
    const chapters = asRecord(entry?.chapters) ?? {}
    return Object.values(chapters).flatMap((chapter) =>
      chapterNumbersOf(asRecord(chapter)?.chapter).map(
        (number): ChapterFact => ({
          number,
          source: 'mangadex',
          ...(volume ? { volume } : {}),
        })
      )
    )
  })
}

/** One feed page of en/ja chapters: titles, volume, date, page count. */
export const parseFeed = (
  body: unknown
): { total: number; facts: ChapterFact[] } => {
  const page = asRecord(body)
  const total = typeof page?.total === 'number' ? page.total : 0
  const facts = asArray(page?.data).flatMap((raw) => {
    const entry = asRecord(raw)
    const attributes = asRecord(entry?.attributes)
    if (!attributes) return []
    const language = asText(attributes.translatedLanguage)
    if (!language || !TITLE_LANGUAGES.includes(language)) return []
    const group = asArray(entry?.relationships)
      .map(asRecord)
      .find((relation) => relation?.type === 'scanlation_group')
    const groupAttributes = asRecord(group?.attributes)
    const official = groupAttributes?.official === true
    const title = asText(attributes.title)
    const volume = asVolume(attributes.volume)
    const publishedAt = asDay(attributes.publishAt ?? attributes.readableAt)
    const groupName = asText(groupAttributes?.name)
    const pages = attributes.pages
    return chapterNumbersOf(attributes.chapter).map(
      (number): ChapterFact => ({
        number,
        source: 'mangadex',
        official,
        ...(title
          ? language === 'ja'
            ? { titleNative: title }
            : { title }
          : {}),
        ...(volume ? { volume } : {}),
        ...(publishedAt ? { publishedAt } : {}),
        ...(groupName ? { publishedBy: groupName } : {}),
        ...(typeof pages === 'number' && pages > 0 ? { pageCount: pages } : {}),
      })
    )
  })
  return { total, facts }
}

export const fetchAggregate = async (getJson: GetJson, id: string) =>
  parseAggregate(await getJson(`${MANGADEX_BASE}/manga/${id}/aggregate`))

export const fetchFeed = async (
  getJson: GetJson,
  id: string
): Promise<ChapterFact[]> => {
  const facts: ChapterFact[] = []
  for (let page = 0; page < MAX_FEED_PAGES; page++) {
    const query = ratings(
      new URLSearchParams({
        limit: String(FEED_LIMIT),
        offset: String(page * FEED_LIMIT),
        includeExternalUrl: '1',
        includeFuturePublishAt: '0',
        'order[chapter]': 'asc',
      })
    )
    for (const language of TITLE_LANGUAGES)
      query.append('translatedLanguage[]', language)
    query.append('includes[]', 'scanlation_group')
    const result = parseFeed(
      await getJson(`${MANGADEX_BASE}/manga/${id}/feed?${query}`)
    )
    facts.push(...result.facts)
    if ((page + 1) * FEED_LIMIT >= result.total) break
  }
  return facts
}
