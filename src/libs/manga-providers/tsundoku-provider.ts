import { createImpitFetch } from './impit-fetch.js'
import { guardProvider } from './run-provider.js'
import {
  SiteClient,
  type SiteClientOptions,
  isSourceEnabled,
} from './site-client.js'
import { pickMangaMatch, selectSearchTitles } from './title-match.js'
import {
  TSUNDOKU_CHAPTER_PATH,
  TSUNDOKU_SERIES_PATH,
  TSUNDOKU_SITE,
  parseTsundokuChapters,
  parseTsundokuSearchHits,
  parseTsundokuText,
} from './tsundoku-parsers.js'
import type {
  MangaLookup,
  MangaPages,
  MangaSeriesRef,
  MangaSourceProvider,
  RawMangaChapter,
} from './types.js'

export const TSUNDOKU_ID = 'tsundoku'
const LANGUAGE = 'pt-BR'
const MAX_SEARCH_TITLES = 3

export interface TsundokuProviderOptions extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

/**
 * Tsundoku Traduções (pt-BR): Portuguese light novel text provider.
 * Strictly filters search hits to entries labelled `novelabel` and serves
 * `contentFormat: 'text'` exclusively.
 */
export class TsundokuProvider implements MangaSourceProvider {
  readonly id = TSUNDOKU_ID
  readonly contentFormat = 'text' as const
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: TsundokuProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('TSUNDOKU')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.client = new SiteClient({
      ...options,
      id: TSUNDOKU_ID,
      fetchImpl: options.fetchImpl ?? createImpitFetch(),
      headers: {
        origin: TSUNDOKU_SITE,
        referer: `${TSUNDOKU_SITE}/`,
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
        const query = new URLSearchParams({ s: title }).toString()
        const html = await this.client.text(`${TSUNDOKU_SITE}/?${query}`)
        const match = pickMangaMatch(
          parseTsundokuSearchHits(html),
          lookup.titles,
          { year: lookup.year, type: lookup.type }
        )
        if (match && TSUNDOKU_SERIES_PATH.test(match.ref)) return match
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
      if (!TSUNDOKU_SERIES_PATH.test(series.ref)) return []

      const html = await this.client.text(`${TSUNDOKU_SITE}${series.ref}`)
      return parseTsundokuChapters(html).map((ch) => ({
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
      if (!TSUNDOKU_CHAPTER_PATH.test(ref)) return undefined
      const html = await this.client.text(`${TSUNDOKU_SITE}${ref}`)
      const text = parseTsundokuText(html)
      if (text.length === 0) return undefined
      return {
        format: 'text',
        pages: [],
        text,
      }
    })
  }
}
