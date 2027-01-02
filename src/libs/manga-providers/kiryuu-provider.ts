import { createImpitFetch } from './impit-fetch.js'
import {
  KIRYUU_CHAPTER_REF,
  KIRYUU_ORIGIN,
  KIRYUU_SLUG,
  parseKiryuuChapters,
  parseKiryuuPages,
  parseKiryuuSearchHits,
} from './kiryuu-parsers.js'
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

export const KIRYUU_ID = 'kiryuu'
const LANGUAGE = 'id'
const MAX_SEARCH_TITLES = 3

export interface KiryuuProviderOptions extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

/**
 * Kiryuu (id): Indonesian manga/manhwa image provider backed by WP-JSON search
 * (`/wp-json/wp/v2/manga`) and unscrambled reader pages on `v8.kiryuu.to`.
 */
export class KiryuuProvider implements MangaSourceProvider {
  readonly id = KIRYUU_ID
  readonly contentFormat = 'images' as const
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: KiryuuProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('KIRYUU')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.client = new SiteClient({
      ...options,
      id: KIRYUU_ID,
      fetchImpl: options.fetchImpl ?? createImpitFetch(),
      headers: {
        referer: `${KIRYUU_ORIGIN}/`,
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
        const body = await this.client.json(
          `${KIRYUU_ORIGIN}/wp-json/wp/v2/manga?search=${encodeURIComponent(title)}&per_page=20`,
          { headers: { Accept: 'application/json' } }
        )
        const match = pickMangaMatch(
          parseKiryuuSearchHits(body),
          lookup.titles,
          { year: lookup.year, type: lookup.type }
        )
        if (match && KIRYUU_SLUG.test(match.ref)) return match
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
      if (!KIRYUU_SLUG.test(series.ref)) return []
      const html = await this.client.text(
        `${KIRYUU_ORIGIN}/manga/${encodeURIComponent(series.ref)}/`
      )
      return parseKiryuuChapters(html, series.ref).map(({ ref, number }) => ({
        language: LANGUAGE,
        number,
        ref,
      }))
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!this.enabled) return undefined
      const match = KIRYUU_CHAPTER_REF.exec(ref)
      const [, slug, chSlug] = match ?? []
      if (slug === undefined || chSlug === undefined) return undefined
      const html = await this.client.text(
        `${KIRYUU_ORIGIN}/manga/${encodeURIComponent(slug)}/${encodeURIComponent(chSlug)}/`
      )
      const pages = parseKiryuuPages(html).map((url) => ({ url }))
      if (pages.length === 0) return undefined
      return {
        pages,
        headers: { Referer: `${KIRYUU_ORIGIN}/` },
      }
    })
  }
}
