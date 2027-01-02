import {
  CHIREADS_CHAPTER_PATH,
  CHIREADS_SERIES_PATH,
  CHIREADS_SITE,
  parseChireadsChapters,
  parseChireadsSearchHits,
  parseChireadsText,
} from './chireads-parsers.js'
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

export const CHIREADS_ID = 'chireads'
const LANGUAGE = 'fr'
const MAX_SEARCH_TITLES = 3

export interface ChireadsProviderOptions extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

/**
 * Chireads (fr): French light novel / web novel text provider.
 * Serves `contentFormat: 'text'` exclusively.
 */
export class ChireadsProvider implements MangaSourceProvider {
  readonly id = CHIREADS_ID
  readonly contentFormat = 'text' as const
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: ChireadsProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('CHIREADS')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.client = new SiteClient({
      ...options,
      id: CHIREADS_ID,
      fetchImpl: options.fetchImpl ?? createImpitFetch(),
      headers: {
        origin: CHIREADS_SITE,
        referer: `${CHIREADS_SITE}/`,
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
        const query = new URLSearchParams({ name: title }).toString()
        const html = await this.client.text(`${CHIREADS_SITE}/search?${query}`)
        const match = pickMangaMatch(
          parseChireadsSearchHits(html),
          lookup.titles,
          { year: lookup.year, type: lookup.type }
        )
        if (match && CHIREADS_SERIES_PATH.test(match.ref)) return match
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
      if (!CHIREADS_SERIES_PATH.test(series.ref)) return []

      const html = await this.client.text(`${CHIREADS_SITE}${series.ref}`)
      return parseChireadsChapters(html).map((ch) => ({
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
      if (!CHIREADS_CHAPTER_PATH.test(ref)) return undefined
      const html = await this.client.text(`${CHIREADS_SITE}${ref}`)
      const text = parseChireadsText(html)
      if (text.length === 0) return undefined
      return {
        format: 'text',
        pages: [],
        text,
      }
    })
  }
}
