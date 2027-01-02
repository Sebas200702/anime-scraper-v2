import { createImpitFetch } from './impit-fetch.js'
import {
  READNOVELFULL_CHAPTER_PATH,
  READNOVELFULL_SERIES_PATH,
  READNOVELFULL_SITE,
  parseReadNovelFullChapters,
  parseReadNovelFullNovelId,
  parseReadNovelFullSearchHits,
  parseReadNovelFullText,
} from './readnovelfull-parsers.js'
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

export const READNOVELFULL_ID = 'readnovelfull'
const LANGUAGE = 'en'
const MAX_SEARCH_TITLES = 3

export interface ReadNovelFullProviderOptions
  extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

/**
 * ReadNovelFull (en): English light novel / web novel text provider.
 * Serves `contentFormat: 'text'` exclusively.
 */
export class ReadNovelFullProvider implements MangaSourceProvider {
  readonly id = READNOVELFULL_ID
  readonly contentFormat = 'text' as const
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: ReadNovelFullProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('READNOVELFULL')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.client = new SiteClient({
      ...options,
      id: READNOVELFULL_ID,
      fetchImpl: options.fetchImpl ?? createImpitFetch(),
      headers: {
        origin: READNOVELFULL_SITE,
        referer: `${READNOVELFULL_SITE}/`,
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
        const html = await this.client.text(
          `${READNOVELFULL_SITE}/novel-list/search?${query}`
        )
        const match = pickMangaMatch(
          parseReadNovelFullSearchHits(html),
          lookup.titles,
          { year: lookup.year, type: lookup.type }
        )
        if (match && READNOVELFULL_SERIES_PATH.test(match.ref)) return match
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
      if (!READNOVELFULL_SERIES_PATH.test(series.ref)) return []

      const seriesHtml = await this.client.text(
        `${READNOVELFULL_SITE}${series.ref}`
      )
      const novelId = parseReadNovelFullNovelId(seriesHtml)
      if (novelId === undefined) return []

      const chaptersHtml = await this.client.text(
        `${READNOVELFULL_SITE}/ajax/chapter-archive?novelId=${encodeURIComponent(novelId)}`
      )
      return parseReadNovelFullChapters(chaptersHtml).map((ch) => ({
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
      if (!READNOVELFULL_CHAPTER_PATH.test(ref)) return undefined
      const html = await this.client.text(`${READNOVELFULL_SITE}${ref}`)
      const text = parseReadNovelFullText(html)
      if (text.length === 0) return undefined
      return {
        format: 'text',
        pages: [],
        text,
      }
    })
  }
}
