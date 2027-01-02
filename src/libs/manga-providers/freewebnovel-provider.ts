import {
  FREEWEBNOVEL_CHAPTER_PATH,
  FREEWEBNOVEL_SERIES_PATH,
  FREEWEBNOVEL_SITE,
  parseFreeWebNovelChapters,
  parseFreeWebNovelSearchHits,
  parseFreeWebNovelText,
  parseFreeWebNovelTotalPages,
} from './freewebnovel-parsers.js'
import { createImpitFetch } from './impit-fetch.js'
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

export const FREEWEBNOVEL_ID = 'freewebnovel'
const LANGUAGE = 'en'
const MAX_SEARCH_TITLES = 3
const MAX_CHAPTER_PAGES = 15
const PAGE_CONCURRENCY = 4

export interface FreeWebNovelProviderOptions
  extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

/**
 * FreeWebNovel (en): English light novel / web novel text provider.
 * Serves `contentFormat: 'text'` exclusively so prose chapters never mix with
 * visual manga/manhwa chapters.
 */
export class FreeWebNovelProvider implements MangaSourceProvider {
  readonly id = FREEWEBNOVEL_ID
  readonly contentFormat = 'text' as const
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: FreeWebNovelProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('FREEWEBNOVEL')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.client = new SiteClient({
      ...options,
      id: FREEWEBNOVEL_ID,
      intervalMs: options.intervalMs ?? 350,
      fetchImpl: options.fetchImpl ?? createImpitFetch(),
      headers: {
        origin: FREEWEBNOVEL_SITE,
        referer: `${FREEWEBNOVEL_SITE}/`,
        ...options.headers,
      },
    })
  }

  search(lookup: MangaLookup): Promise<MangaSeriesRef | undefined> {
    return guardProvider(this.id, 'search', undefined, async () => {
      if (!this.enabled) return undefined
      for (const title of selectSearchTitles(lookup.titles, {
        max: MAX_SEARCH_TITLES,
        latinOnly: true,
      })) {
        const html = await this.client.text(`${FREEWEBNOVEL_SITE}/search`, {
          method: 'POST',
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({ keyword: title }).toString(),
        })
        const match = pickMangaMatch(
          parseFreeWebNovelSearchHits(html),
          lookup.titles,
          { year: lookup.year, type: lookup.type }
        )
        if (match && FREEWEBNOVEL_SERIES_PATH.test(match.ref)) return match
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
      if (!FREEWEBNOVEL_SERIES_PATH.test(series.ref)) return []

      const firstHtml = await this.client.text(
        `${FREEWEBNOVEL_SITE}${series.ref}`
      )
      const totalPages = Math.min(
        parseFreeWebNovelTotalPages(firstHtml),
        MAX_CHAPTER_PAGES
      )

      const seen = new Set<string>()
      const chapters: RawMangaChapter[] = []
      const append = (html: string) => {
        for (const ch of parseFreeWebNovelChapters(html)) {
          if (seen.has(ch.ref)) continue
          seen.add(ch.ref)
          chapters.push({
            language: LANGUAGE,
            number: ch.number,
            ref: ch.ref,
            ...(ch.title !== undefined ? { title: ch.title } : {}),
          })
        }
      }

      append(firstHtml)
      for (let start = 2; start <= totalPages; start += PAGE_CONCURRENCY) {
        const end = Math.min(start + PAGE_CONCURRENCY - 1, totalPages)
        const pageNumbers: number[] = []
        for (let page = start; page <= end; page += 1) {
          pageNumbers.push(page)
        }
        const pagesHtml = await Promise.all(
          pageNumbers.map((page) =>
            this.client.text(`${FREEWEBNOVEL_SITE}${series.ref}?page=${page}`)
          )
        )
        for (const html of pagesHtml) {
          append(html)
        }
      }

      return chapters
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!this.enabled) return undefined
      if (!FREEWEBNOVEL_CHAPTER_PATH.test(ref)) return undefined
      const html = await this.client.text(`${FREEWEBNOVEL_SITE}${ref}`)
      const text = parseFreeWebNovelText(html)
      if (text.length === 0) return undefined
      return {
        format: 'text',
        pages: [],
        text,
      }
    })
  }
}
