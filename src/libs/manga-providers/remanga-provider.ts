import { createImpitFetch } from './impit-fetch.js'
import {
  CHAPTER_ID,
  REMANGA_API,
  REMANGA_SITE,
  SERIES_DIR,
  parseRemangaBranchId,
  parseRemangaChapters,
  parseRemangaPages,
  parseRemangaSearchHits,
} from './remanga-parsers.js'
import { guardProvider } from './run-provider.js'
import {
  SiteClient,
  type SiteClientOptions,
  isSourceEnabled,
} from './site-client.js'
import { pickMangaMatch, selectSearchTitles } from './title-match.js'
import type {
  MangaLookup,
  MangaPages,
  MangaSeriesRef,
  MangaSourceProvider,
  RawMangaChapter,
} from './types.js'

export const REMANGA_ID = 'remanga'
const LANGUAGE = 'ru'
const MAX_SEARCH_TITLES = 3
const CHAPTER_PAGE_SIZE = 100
const MAX_CHAPTER_PAGES = 5

export interface RemangaProviderOptions extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

/**
 * Remanga (ru): v2 JSON API (search, best branch chapters, free chapter pages).
 * Uses `impit` (Chrome TLS) by default because Remanga rejects plain Bun TLS.
 */
export class RemangaProvider implements MangaSourceProvider {
  readonly id = REMANGA_ID
  readonly contentFormat = 'images' as const
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: RemangaProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('REMANGA')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.client = new SiteClient({
      ...options,
      id: REMANGA_ID,
      fetchImpl: options.fetchImpl ?? createImpitFetch(),
      headers: {
        referer: REMANGA_SITE,
        origin: REMANGA_SITE.slice(0, -1),
        ...options.headers,
      },
    })
  }

  search(lookup: MangaLookup): Promise<MangaSeriesRef | undefined> {
    return guardProvider(this.id, 'search', undefined, async () => {
      if (!this.enabled) return undefined
      for (const title of selectSearchTitles(lookup.titles, {
        max: MAX_SEARCH_TITLES,
      })) {
        const query = new URLSearchParams({ query: title, count: '10' })
        const body = await this.client.json(`${REMANGA_API}/search/?${query}`)
        const match = pickMangaMatch(
          parseRemangaSearchHits(body),
          lookup.titles,
          { year: lookup.year, type: lookup.type }
        )
        if (match && SERIES_DIR.test(match.ref)) return match
      }
      return undefined
    })
  }

  listChapters(
    series: MangaSeriesRef,
    languages: readonly string[]
  ): Promise<readonly RawMangaChapter[]> {
    return guardProvider(this.id, 'listChapters', [], async () => {
      if (!this.enabled || !languages.includes(LANGUAGE)) return []
      if (!SERIES_DIR.test(series.ref)) return []
      const detail = await this.client.json(
        `${REMANGA_API}/titles/${encodeURIComponent(series.ref)}/`
      )
      const branchId = parseRemangaBranchId(detail)
      if (branchId === undefined) return []
      const chapters: RawMangaChapter[] = []
      const seen = new Set<string>()
      for (let page = 1; page <= MAX_CHAPTER_PAGES; page += 1) {
        const query = new URLSearchParams({
          branch_id: String(branchId),
          count: String(CHAPTER_PAGE_SIZE),
          page: String(page),
        })
        const body = await this.client.json(
          `${REMANGA_API}/titles/chapters/?${query}`
        )
        const batch = parseRemangaChapters(body)
        if (batch.length === 0) break
        for (const { ref, number, title } of batch) {
          if (seen.has(number)) continue
          seen.add(number)
          chapters.push({
            language: LANGUAGE,
            number,
            ref,
            ...(title !== undefined ? { title } : {}),
          })
        }
        if (batch.length < CHAPTER_PAGE_SIZE) break
      }
      return chapters
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!this.enabled || !CHAPTER_ID.test(ref)) return undefined
      const body = await this.client.json(
        `${REMANGA_API}/titles/chapters/${ref}/`
      )
      const pages = parseRemangaPages(body).map((url) => ({ url }))
      if (pages.length === 0) return undefined
      return { pages, headers: { Referer: REMANGA_SITE } }
    })
  }
}
