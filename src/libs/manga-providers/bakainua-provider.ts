import {
  BAKAINUA_ORIGIN,
  BAKAINUA_SLUG,
  parseBakaInUaChapters,
  parseBakaInUaSearchHits,
  parseBakaInUaText,
} from './bakainua-parsers.js'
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

export const BAKAINUA_ID = 'bakainua'
const LANGUAGE = 'uk'
const MAX_SEARCH_TITLES = 3
const SAFE_CHAPTER_PATH = /^\/chapters\/[a-z0-9][a-z0-9._-]*$/i

export interface BakaInUaProviderOptions extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

/**
 * Baka.in.ua (uk): Ukrainian light novel / web novel text provider backed by
 * clean SSR HTML (`/fictions`, `/chapters`).
 */
export class BakaInUaProvider implements MangaSourceProvider {
  readonly id = BAKAINUA_ID
  readonly contentFormat = 'text' as const
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: BakaInUaProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('BAKAINUA')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.client = new SiteClient({
      ...options,
      id: BAKAINUA_ID,
      fetchImpl: options.fetchImpl ?? createImpitFetch(),
      headers: {
        referer: `${BAKAINUA_ORIGIN}/`,
        ...options.headers,
      },
    })
  }

  search(lookup: MangaLookup): Promise<MangaSeriesRef | undefined> {
    return guardProvider(this.id, 'search', undefined, async () => {
      if (!this.enabled) return undefined
      for (const title of selectSearchTitles(lookup.titles, {
        max: MAX_SEARCH_TITLES,
        latinOnly: false,
      })) {
        const html = await this.client.text(
          `${BAKAINUA_ORIGIN}/fictions?q=${encodeURIComponent(title)}`
        )
        const match = pickMangaMatch(
          parseBakaInUaSearchHits(html),
          lookup.titles,
          { year: lookup.year, type: lookup.type }
        )
        if (match && BAKAINUA_SLUG.test(match.ref)) return match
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
      if (!BAKAINUA_SLUG.test(series.ref)) return []
      const html = await this.client.text(
        `${BAKAINUA_ORIGIN}/fictions/${encodeURIComponent(series.ref)}`
      )
      return parseBakaInUaChapters(html).map(({ ref, number, title }) => ({
        language: LANGUAGE,
        number,
        ref,
        ...(title !== undefined ? { title } : {}),
      }))
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!this.enabled || !SAFE_CHAPTER_PATH.test(ref)) return undefined
      const html = await this.client.text(`${BAKAINUA_ORIGIN}${ref}`)
      const text = parseBakaInUaText(html)
      if (text.length === 0) return undefined
      return {
        format: 'text',
        pages: [],
        text,
      }
    })
  }
}
