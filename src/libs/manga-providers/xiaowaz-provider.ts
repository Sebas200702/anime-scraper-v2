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
import {
  XIAOWAZ_CHAPTER_PATH,
  XIAOWAZ_SERIES_PATH,
  XIAOWAZ_SITE,
  parseXiaoWazChapters,
  parseXiaoWazSearchHits,
  parseXiaoWazText,
} from './xiaowaz-parsers.js'

export const XIAOWAZ_ID = 'xiaowaz'
const LANGUAGE = 'fr'
const MAX_SEARCH_TITLES = 3

export interface XiaoWazProviderOptions extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

/**
 * XiaoWaz (fr): French light novel / web novel text provider.
 * Serves `contentFormat: 'text'` exclusively.
 */
export class XiaoWazProvider implements MangaSourceProvider {
  readonly id = XIAOWAZ_ID
  readonly contentFormat = 'text' as const
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: XiaoWazProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('XIAOWAZ')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.client = new SiteClient({
      ...options,
      id: XIAOWAZ_ID,
      fetchImpl: options.fetchImpl ?? createImpitFetch(),
      headers: {
        referer: `${XIAOWAZ_SITE}/`,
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
        const html = await this.client.text(
          `${XIAOWAZ_SITE}/?s=${encodeURIComponent(title)}`
        )
        const match = pickMangaMatch(
          parseXiaoWazSearchHits(html),
          lookup.titles,
          { year: lookup.year, type: lookup.type }
        )
        if (match && XIAOWAZ_SERIES_PATH.test(match.ref)) return match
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
      if (!XIAOWAZ_SERIES_PATH.test(series.ref)) return []
      const html = await this.client.text(`${XIAOWAZ_SITE}${series.ref}`)
      return parseXiaoWazChapters(html).map(({ ref, number, title }) => ({
        language: LANGUAGE,
        number,
        ref,
        ...(title !== undefined ? { title } : {}),
      }))
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!this.enabled) return undefined
      if (!XIAOWAZ_CHAPTER_PATH.test(ref)) return undefined
      const html = await this.client.text(`${XIAOWAZ_SITE}${ref}`)
      const text = parseXiaoWazText(html)
      if (text.length === 0) return undefined
      return {
        format: 'text',
        pages: [],
        text,
      }
    })
  }
}
