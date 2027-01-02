import {
  FAREEQX_CHAPTER_REF,
  FAREEQX_ORIGIN,
  FAREEQX_SLUG,
  parseFareeqXChapters,
  parseFareeqXPages,
  parseFareeqXSearchHits,
} from './fareeqx-parsers.js'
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

export const FAREEQX_ID = 'fareeqx'
const LANGUAGE = 'ar'
const MAX_SEARCH_TITLES = 3

export interface FareeqXProviderOptions extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

/**
 * FareeqX / OlympusStaff (ar): Arabic manga/manhwa image provider backed by
 * `/ajax/search`, `/series/{slug}` and unscrambled reader image pages.
 */
export class FareeqXProvider implements MangaSourceProvider {
  readonly id = FAREEQX_ID
  readonly contentFormat = 'images' as const
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: FareeqXProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('FAREEQX')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.client = new SiteClient({
      ...options,
      id: FAREEQX_ID,
      fetchImpl: options.fetchImpl ?? createImpitFetch(),
      headers: {
        referer: `${FAREEQX_ORIGIN}/`,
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
          `${FAREEQX_ORIGIN}/ajax/search?keyword=${encodeURIComponent(title)}`,
          {
            headers: {
              'x-requested-with': 'XMLHttpRequest',
              referer: `${FAREEQX_ORIGIN}/`,
            },
          }
        )
        const match = pickMangaMatch(
          parseFareeqXSearchHits(html),
          lookup.titles,
          { year: lookup.year, type: lookup.type }
        )
        if (match && FAREEQX_SLUG.test(match.ref)) return match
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
      if (!FAREEQX_SLUG.test(series.ref)) return []
      const html = await this.client.text(
        `${FAREEQX_ORIGIN}/series/${encodeURIComponent(series.ref)}`
      )
      return parseFareeqXChapters(html, series.ref).map(({ ref, number }) => ({
        language: LANGUAGE,
        number,
        ref,
      }))
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!this.enabled) return undefined
      const match = FAREEQX_CHAPTER_REF.exec(ref)
      const [, slug, chapterNo] = match ?? []
      if (slug === undefined || chapterNo === undefined) return undefined
      const html = await this.client.text(
        `${FAREEQX_ORIGIN}/series/${encodeURIComponent(slug)}/${chapterNo}`
      )
      const pages = parseFareeqXPages(html).map((url) => ({ url }))
      if (pages.length === 0) return undefined
      return {
        pages,
        headers: { Referer: `${FAREEQX_ORIGIN}/` },
      }
    })
  }
}
