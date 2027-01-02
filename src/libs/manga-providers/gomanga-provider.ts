import {
  GOMANGA_CHAPTER_PATH,
  GOMANGA_ORIGIN,
  GOMANGA_SLUG,
  parseGoMangaChapters,
  parseGoMangaPages,
  parseGoMangaSearchHits,
} from './gomanga-parsers.js'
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

export const GOMANGA_ID = 'gomanga'
const LANGUAGE = 'th'
const MAX_SEARCH_TITLES = 3

export interface GoMangaProviderOptions extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

/**
 * Go-Manga (th): Thai manga/manhwa image provider backed by MangaStream WP
 * (`www.go-mangax.com`, `ts_reader.run` unscrambled webp pages).
 */
export class GoMangaProvider implements MangaSourceProvider {
  readonly id = GOMANGA_ID
  readonly contentFormat = 'images' as const
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: GoMangaProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('GOMANGA')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.client = new SiteClient({
      ...options,
      id: GOMANGA_ID,
      fetchImpl: options.fetchImpl ?? createImpitFetch(),
      headers: {
        referer: `${GOMANGA_ORIGIN}/`,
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
          `${GOMANGA_ORIGIN}/?s=${encodeURIComponent(title)}`
        )
        const match = pickMangaMatch(
          parseGoMangaSearchHits(html),
          lookup.titles,
          { year: lookup.year, type: lookup.type }
        )
        if (match && GOMANGA_SLUG.test(match.ref)) return match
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
      if (!GOMANGA_SLUG.test(series.ref)) return []
      const html = await this.client.text(
        `${GOMANGA_ORIGIN}/${encodeURIComponent(series.ref)}/`
      )
      return parseGoMangaChapters(html, series.ref).map(({ ref, number }) => ({
        language: LANGUAGE,
        number,
        ref,
      }))
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!this.enabled || !GOMANGA_CHAPTER_PATH.test(ref)) return undefined
      const html = await this.client.text(`${GOMANGA_ORIGIN}${ref}`)
      const pages = parseGoMangaPages(html).map((url) => ({ url }))
      if (pages.length === 0) return undefined
      return {
        pages,
        headers: { Referer: `${GOMANGA_ORIGIN}/` },
      }
    })
  }
}
