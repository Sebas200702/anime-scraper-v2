import { createImpitFetch } from './impit-fetch.js'
import {
  NOVELFULL_CHAPTER_PATH,
  NOVELFULL_SERIES_PATH,
  NOVELFULL_SITE,
  parseNovelFullChapters,
  parseNovelFullNovelId,
  parseNovelFullSearchHits,
  parseNovelFullText,
} from './novelfull-parsers.js'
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

export const NOVELFULL_ID = 'novelfull'
export const NOVELFULLCOM_ID = 'novelfullcom'
export const NOVELFULLCOM_SITE = 'https://novelfull.com'
const LANGUAGE = 'en'
const MAX_SEARCH_TITLES = 3

export interface NovelFullProviderOptions
  extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
  readonly id?: string
  readonly site?: string
  readonly envKey?: string
}

/**
 * NovelFull (en): English light novel / web novel text provider (`novelfull.net`).
 * Serves `contentFormat: 'text'` exclusively.
 */
export class NovelFullProvider implements MangaSourceProvider {
  readonly id: string
  readonly contentFormat = 'text' as const
  readonly languages: readonly string[]
  private readonly site: string
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: NovelFullProviderOptions = {}) {
    this.id = options.id ?? NOVELFULL_ID
    this.site = (options.site ?? NOVELFULL_SITE).replace(/\/+$/, '')
    this.enabled = options.enabled ?? isSourceEnabled(options.envKey ?? 'NOVELFULL')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.client = new SiteClient({
      ...options,
      id: this.id,
      fetchImpl: options.fetchImpl ?? createImpitFetch(),
      headers: {
        origin: this.site,
        referer: `${this.site}/`,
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
        const query = new URLSearchParams({ keyword: title }).toString()
        const html = await this.client.text(`${this.site}/search?${query}`)
        const match = pickMangaMatch(
          parseNovelFullSearchHits(html, this.site),
          lookup.titles,
          { year: lookup.year, type: lookup.type }
        )
        if (match && NOVELFULL_SERIES_PATH.test(match.ref)) return match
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
      if (!NOVELFULL_SERIES_PATH.test(series.ref)) return []

      const seriesHtml = await this.client.text(`${this.site}${series.ref}`)
      const novelId = parseNovelFullNovelId(seriesHtml)
      if (novelId === undefined) return []

      const chaptersHtml = await this.client.text(
        `${this.site}/ajax-chapter-option?novelId=${encodeURIComponent(novelId)}`
      )
      return parseNovelFullChapters(chaptersHtml, this.site).map((ch) => ({
        language: LANGUAGE,
        number: ch.number,
        ref: ch.ref,
        ...(ch.title !== undefined ? { title: ch.title } : {}),
      }))
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!this.enabled) return undefined
      if (!NOVELFULL_CHAPTER_PATH.test(ref)) return undefined
      const html = await this.client.text(`${this.site}${ref}`)
      const text = parseNovelFullText(html)
      if (text.length === 0) return undefined
      return {
        format: 'text',
        pages: [],
        text,
      }
    })
  }
}

/** NovelFull.com mirror (`novelfull.com`), hosts additional LNs like `Overlord (LN)`. */
export class NovelFullComProvider extends NovelFullProvider {
  constructor(options: NovelFullProviderOptions = {}) {
    super({
      ...options,
      id: NOVELFULLCOM_ID,
      site: NOVELFULLCOM_SITE,
      envKey: 'NOVELFULLCOM',
    })
  }
}
